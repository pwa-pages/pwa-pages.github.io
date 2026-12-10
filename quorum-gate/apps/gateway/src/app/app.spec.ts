import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GatewayRepository } from './repository';
import { createApp } from './app';
import type { UpstreamEndpoint } from '@quorum-gate/shared-types';

type UpstreamReply = (
  request: unknown,
  headers: IncomingHttpHeaders,
) => { status?: number; body: string };

describe('QuorumGate gateway', () => {
  let app: ReturnType<typeof createApp>;
  let repository: GatewayRepository;
  const upstreams: Server[] = [];

  beforeEach(() => {
    repository = new GatewayRepository(':memory:');
    app = createApp({
      repository,
      config: {
        logLevel: 'silent',
        managementApi: {
          bearerToken: 'test-secret-token-12345678901234567890',
          allowPrivateUpstreams: true,
        },
        maxConcurrentUpstreamRequests: 8,
      },
    });
  });

  afterEach(async () => {
    await app.close();
    repository.close();
    for (const upstream of upstreams.splice(0)) {
      upstream.closeAllConnections();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it('serves health and protects management routes', async () => {
    expect((await app.inject('/api/health')).json()).toEqual({ status: 'ok' });
    expect((await app.inject('/api/listeners')).statusCode).toBe(401);
    const authorized = await app.inject({
      url: '/api/blockchains',
      headers: {
        authorization: 'Bearer test-secret-token-12345678901234567890',
      },
    });

    expect(authorized.statusCode).toBe(200);
    expect(authorized.json()).toHaveLength(1);
    expect(authorized.json()[0].id).toBe('bsc');
  });

  it('keeps API and RPC 404s distinct from production dashboard fallbacks', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'quorumgate-dashboard-'));
    const staticRepository = new GatewayRepository(':memory:');
    writeFileSync(join(directory, 'index.html'), '<h1>QuorumGate</h1>');
    writeFileSync(join(directory, 'app.js'), 'console.log("app");');
    const staticApp = createApp({
      dashboardPath: directory,
      repository: staticRepository,
      config: {
        managementApi: {
          bearerToken: 'test-secret-token-12345678901234567890',
          allowPrivateUpstreams: false,
        },
      },
    });
    try {
      expect((await staticApp.inject('/')).statusCode).toBe(200);
      expect(
        (
          await staticApp.inject({
            url: '/settings',
            headers: { accept: 'text/html' },
          })
        ).statusCode,
      ).toBe(200);
      expect((await staticApp.inject('/app.js')).statusCode).toBe(200);
      expect(
        (
          await staticApp.inject({
            url: '/rpc/missing',
            headers: { accept: 'text/html' },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await staticApp.inject({
            url: '/api/missing',
            headers: {
              accept: 'text/html',
              authorization: 'Bearer test-secret-token-12345678901234567890',
            },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await staticApp.close();
      staticRepository.close();
      rmSync(directory, { recursive: true });
    }
  });

  it('rejects duplicate endpoint URLs and invalid active quorum configurations', async () => {
    const duplicate = await createListener({
      id: 'invalid',
      slug: 'invalid',
      enabled: false,
      quorum: 1,
      endpoints: [
        endpoint('a', 'http://localhost:9000/rpc', 'primary'),
        endpoint('b', 'http://localhost:9000/rpc', 'validator'),
      ],
    });
    expect(duplicate.statusCode).toBe(400);

    const noPrimary = await createListener({
      id: 'no-primary',
      slug: 'no-primary',
      enabled: true,
      quorum: 1,
      endpoints: [endpoint('a', 'http://localhost:9001/rpc', 'validator')],
    });
    expect(noPrimary.statusCode).toBe(400);
  });

  it('allows incomplete disabled listeners and rejects unsupported blockchains', async () => {
    const incomplete = await createListener({
      id: 'draft',
      slug: 'draft',
      enabled: false,
      quorum: 1,
      endpoints: [],
    });
    expect(incomplete.statusCode).toBe(200);

    const unsupported = await createListener({
      id: 'other-chain',
      slug: 'other-chain',
      blockchain: 'ethereum',
      enabled: false,
      quorum: 1,
      endpoints: [],
    });
    expect(unsupported.statusCode).toBe(400);
  });

  it('converts saved EVM/BSC listener records to the single blockchain field', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/listeners',
      headers: managementHeaders,
      payload: {
        id: 'legacy-bsc',
        slug: 'legacy-bsc',
        name: 'Legacy BSC',
        nodeType: 'evm',
        network: 'bsc',
        enabled: false,
        quorum: 1,
        timeoutMs: 10000,
        endpoints: [],
      },
    });

    expect(response.statusCode).toBe(200);
    const saved = repository.listListeners()[0];
    expect(saved).toMatchObject({ id: 'legacy-bsc', blockchain: 'bsc' });
    expect(saved).not.toHaveProperty('nodeType');
    expect(saved).not.toHaveProperty('network');
  });

  it('preserves primary response bytes and requires validators to match the primary', async () => {
    const primaryBody =
      '{ "jsonrpc" : "2.0", "id": 11, "result": {"b":2,"a":1} }\n';
    const primary = await startUpstream(() => ({ body: primaryBody }));
    const validator = await startUpstream(() => ({
      body: '{"result":{"a":1,"b":2},"id":11,"jsonrpc":"2.0"}',
    }));
    const disagreement = await startUpstream(() => ({
      body: '{"jsonrpc":"2.0","id":11,"result":{"a":1,"b":3}}',
    }));
    await saveListener(
      activeListener('strict', [
        endpoint('p', primary, 'primary'),
        endpoint('v1', validator, 'validator'),
        endpoint('v2', disagreement, 'validator'),
      ]),
    );

    const success = await rpc('strict');
    expect(success.statusCode).toBe(200);
    expect(success.body).toBe(primaryBody);

    await saveListener(
      activeListener('strict', [
        endpoint('p', primary, 'primary'),
        endpoint('v1', disagreement, 'validator'),
      ]),
    );
    const failure = await rpc('strict');
    expect(failure.json().error.code).toBe(-32001);
    expect(failure.json().error.data.agreeing).toBe(1);
  });

  it('treats the primary as mandatory and rejects malformed response IDs', async () => {
    const badPrimary = await startUpstream(() => ({
      status: 500,
      body: 'unavailable',
    }));
    const validator = await startUpstream(() => ({
      body: '{"jsonrpc":"2.0","id":17,"result":"0x38"}',
    }));
    await saveListener(
      activeListener('primary-down', [
        endpoint('p', badPrimary, 'primary'),
        endpoint('v', validator, 'validator'),
      ]),
    );
    const response = await rpc('primary-down');
    expect(response.json().error.code).toBe(-32001);
    expect(response.json().error.data.primaryAvailable).toBe(false);
  });

  it('does not count timed-out providers toward quorum', async () => {
    const primary = await startUpstream(
      () => ({ body: '{"jsonrpc":"2.0","id":11,"result":"0x38"}' }),
      250,
    );
    const validator = await startUpstream(
      () => ({ body: '{"jsonrpc":"2.0","id":11,"result":"0x38"}' }),
      250,
    );
    await saveListener({
      ...activeListener('timeouts', [
        endpoint('p', primary, 'primary'),
        endpoint('v', validator, 'validator'),
      ]),
      timeoutMs: 100,
    });
    const response = await rpc('timeouts');
    expect(response.json().error.code).toBe(-32001);
    await new Promise((resolve) => setImmediate(resolve));
    const history = repository.getHistory('timeouts', 10);
    expect(history[0]).toMatchObject({
      success: false,
      timedOutProviders: 2,
      agreeingProviders: 0,
    });
  });

  it('rejects unsupported methods without contacting any upstream', async () => {
    let calls = 0;
    const server = await startUpstream(() => {
      calls++;
      return { body: '{"jsonrpc":"2.0","id":11,"result":"0x38"}' };
    });
    await saveListener(
      activeListener('readonly', [endpoint('p', server, 'primary')]),
    );
    const response = await app.inject({
      method: 'POST',
      url: '/rpc/readonly',
      headers: { 'content-type': 'application/json' },
      payload:
        '{"jsonrpc":"2.0","method":"eth_sendRawTransaction","params":["0xdead"],"id":1}',
    });
    expect(response.json().error.code).toBe(-32601);
    expect(response.json().id).toBe(1);
    expect(calls).toBe(0);
  });

  it('keeps listener configurations independent and rejects disabled slugs', async () => {
    const one = await startUpstream(() => ({
      body: '{"jsonrpc":"2.0","id":11,"result":"0x38"}',
    }));
    const two = await startUpstream(() => ({
      body: '{"jsonrpc":"2.0","id":11,"result":"0x61"}',
    }));
    await saveListener(activeListener('one', [endpoint('p1', one, 'primary')]));
    await saveListener(activeListener('two', [endpoint('p2', two, 'primary')]));
    const first = await app.inject({
      method: 'POST',
      url: '/rpc/one',
      headers: { 'content-type': 'application/json' },
      payload: rpcRequest(),
    });
    const second = await app.inject({
      method: 'POST',
      url: '/rpc/two',
      headers: { 'content-type': 'application/json' },
      payload: rpcRequest(),
    });
    expect(first.json().result).toBe('0x38');
    expect(second.json().result).toBe('0x61');
    await saveListener({ ...activeListener('disabled', []), enabled: false });
    expect((await rpc('disabled')).json().error.code).toBe(-32004);
  });

  it('uses an immutable listener snapshot for in-flight RPC calls', async () => {
    let oldValidatorCalls = 0;
    const primary = await startUpstream(
      () => ({ body: '{"jsonrpc":"2.0","id":11,"result":"0x38"}' }),
      75,
    );
    const oldValidator = await startUpstream(() => {
      oldValidatorCalls++;
      return { body: '{"jsonrpc":"2.0","id":11,"result":"0x38"}' };
    }, 75);
    const newValidator = await startUpstream(() => ({
      body: '{"jsonrpc":"2.0","id":11,"result":"0x99"}',
    }));
    await saveListener(
      activeListener('snapshot', [
        endpoint('p', primary, 'primary'),
        endpoint('v', oldValidator, 'validator'),
      ]),
    );

    const request = rpc('snapshot');
    await new Promise((resolve) => setTimeout(resolve, 10));
    await saveListener(
      activeListener('snapshot', [
        endpoint('p', primary, 'primary'),
        endpoint('v', newValidator, 'validator'),
      ]),
    );
    expect((await request).json().result).toBe('0x38');
    expect(oldValidatorCalls).toBe(1);
  });

  it('does not expose endpoint credentials in listener API responses or exports', async () => {
    let receivedAuthorization: string | undefined;
    const upstream = await startUpstream((_request, headers) => {
      receivedAuthorization = headers.authorization;
      return { body: '{"jsonrpc":"2.0","id":1,"result":"client"}' };
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/listeners',
      headers: managementHeaders,
      payload: {
        ...activeListener('secret-listener', [
          {
            ...endpoint('p', upstream, 'primary'),
            authentication: { type: 'bearer', token: 'upstream-secret' },
          } as UpstreamEndpoint,
        ]),
        enabled: false,
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain('upstream-secret');
    const redacted = response.json()[0];
    expect(redacted.endpoints[0].authenticationConfigured).toBe(true);
    const update = await app.inject({
      method: 'PUT',
      url: '/api/listeners/secret-listener',
      headers: managementHeaders,
      payload: { ...redacted, name: 'Updated name' },
    });
    expect(update.statusCode).toBe(200);
    const testResult = await app.inject({
      method: 'POST',
      url: '/api/listeners/secret-listener/endpoints/p/test',
      headers: managementHeaders,
      payload: {},
    });
    expect(testResult.json().success).toBe(true);
    expect(receivedAuthorization).toBe('Bearer upstream-secret');
    const exported = await app.inject({
      url: '/api/listeners/export',
      headers: managementHeaders,
    });
    expect(exported.body).not.toContain('upstream-secret');
    expect(exported.body).toContain('"authenticationConfigured":true');
  });

  async function createListener(value: unknown) {
    return app.inject({
      method: 'POST',
      url: '/api/listeners',
      headers: managementHeaders,
      payload: listenerBody(value),
    });
  }

  async function saveListener(listener: ReturnType<typeof activeListener>) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/listeners',
      headers: managementHeaders,
      payload: listener,
    });
    if (response.statusCode === 409) {
      return app.inject({
        method: 'PUT',
        url: `/api/listeners/${listener.id}`,
        headers: managementHeaders,
        payload: listener,
      });
    }
    expect(response.statusCode).toBe(200);
    return response;
  }

  async function rpc(slug: string) {
    return app.inject({
      method: 'POST',
      url: `/rpc/${slug}`,
      headers: { 'content-type': 'application/json' },
      payload: rpcRequest(),
    });
  }

  async function startUpstream(
    respond: UpstreamReply,
    delayMs = 0,
  ): Promise<string> {
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      request.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const result = respond(JSON.parse(body), request.headers);
        setTimeout(() => {
          response.statusCode = result.status ?? 200;
          response.setHeader('content-type', 'application/json');
          response.end(result.body);
        }, delayMs);
      });
    });
    upstreams.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('No test port');
    return `http://127.0.0.1:${address.port}/rpc`;
  }
});

const managementHeaders = {
  authorization: 'Bearer test-secret-token-12345678901234567890',
  'content-type': 'application/json',
};

function rpcRequest(): string {
  return '{"jsonrpc":"2.0","method":"eth_chainId","id":11}';
}

function endpoint(id: string, url: string, role: 'primary' | 'validator') {
  return { id, name: id, url, enabled: true, role };
}

function activeListener(
  slug: string,
  endpoints: ReturnType<typeof endpoint>[],
) {
  return {
    id: slug,
    slug,
    name: slug,
    blockchain: 'bsc',
    enabled: true,
    quorum: endpoints.length > 1 ? 2 : 1,
    timeoutMs: 2000,
    endpoints,
  };
}

function listenerBody(value: unknown) {
  const base = {
    id: 'draft',
    slug: 'draft',
    name: 'draft',
    blockchain: 'bsc',
    enabled: false,
    quorum: 1,
    timeoutMs: 10000,
    endpoints: [],
    ...(value as object),
  };
  return base;
}
