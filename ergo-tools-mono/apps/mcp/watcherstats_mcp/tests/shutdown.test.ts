import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const entry = resolve(
  import.meta.dirname,
  '../../../../dist/apps/mcp/watcherstats_mcp/main.js'
);
const timeoutMs = 4000;
const build = existsSync(entry);

interface Started {
  child: ChildProcess;
  dir: string;
  log: string;
  exited: Promise<{ code: number | null; signal: string | null; ms: number }>;
}

function start(transport: 'stdio' | 'http', port = 0): Started {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-shutdown-'));
  const log = join(dir, 'mcp.log');
  const child = spawn(process.execPath, [entry], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      MCP_TRANSPORT: transport,
      MCP_LOG_LOCATION: log,
      MCP_SHUTDOWN_TIMEOUT_MS: String(timeoutMs),
      WATCHERSTATS_MCP_STORAGE_DIR: dir,
      // Unreachable node: refreshes fail, which must not stop the server.
      WATCHERSTATS_MCP_NODE_URL: 'http://127.0.0.1:1'
    }
  });
  child.stderr?.resume();
  child.stdout?.resume();
  const began = Date.now();
  const exited = new Promise<Started['exited'] extends Promise<infer R> ? R : never>(
    (done) => child.once('exit', (code, signal) =>
      done({ code, signal, ms: Date.now() - began }))
  );
  return { child, dir, log, exited };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cleanup(s: Started) {
  if (s.child.exitCode === null) s.child.kill('SIGKILL');
  await s.exited;
  rmSync(s.dir, { recursive: true, force: true });
}

const logText = (s: Started) =>
  existsSync(s.log) ? readFileSync(s.log, 'utf8') : '';

test('stdin closing terminates the stdio server', { skip: !build }, async () => {
  const s = start('stdio');
  try {
    await sleep(1500);
    assert.equal(s.child.exitCode, null);
    s.child.stdin?.end();
    const result = await s.exited;
    assert.equal(result.code, 0);
    assert.ok(result.ms < timeoutMs + 2000);
    const log = logText(s);
    assert.match(log, /shutdown started/);
    assert.match(log, /storage-close/);
    assert.match(log, /shutdown complete/);
  } finally {
    await cleanup(s);
  }
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  test(`${signal} terminates the stdio server cleanly`, { skip: !build }, async () => {
    const s = start('stdio');
    try {
      await sleep(1500);
      s.child.kill(signal);
      const result = await s.exited;
      assert.equal(result.code, 0);
      assert.match(logText(s), new RegExp(`"reason":"${signal}"`));
    } finally {
      await cleanup(s);
    }
  });
}

test('repeated shutdown requests are safe', { skip: !build }, async () => {
  const s = start('stdio');
  try {
    await sleep(1500);
    s.child.kill('SIGTERM');
    s.child.stdin?.end();
    const result = await s.exited;
    assert.equal(result.code, 0);
    assert.equal((logText(s).match(/shutdown complete/g) ?? []).length, 1);
  } finally {
    await cleanup(s);
  }
});

test('shutdown during an active refresh exits', { skip: !build }, async () => {
  const s = start('stdio');
  try {
    // Shut down immediately, while the initial refresh is still running.
    await sleep(200);
    s.child.stdin?.end();
    const result = await s.exited;
    assert.ok(result.ms < timeoutMs + 2000);
    assert.notEqual(result.signal, 'SIGKILL');
  } finally {
    await cleanup(s);
  }
});

test('server exits when stdin is /dev/null', { skip: !build }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-shutdown-'));
  const began = Date.now();
  const child = spawn(process.execPath, [entry], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      MCP_TRANSPORT: 'stdio',
      MCP_LOG_LOCATION: join(dir, 'mcp.log'),
      MCP_SHUTDOWN_TIMEOUT_MS: String(timeoutMs),
      WATCHERSTATS_MCP_STORAGE_DIR: dir,
      WATCHERSTATS_MCP_NODE_URL: 'http://127.0.0.1:1'
    }
  });
  child.stdout.resume();
  child.stderr.resume();
  try {
    await new Promise((done) => child.once('exit', done));
    assert.ok(Date.now() - began < timeoutMs + 2000);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP mode ignores stdin closure and stops on SIGTERM', { skip: !build }, async () => {
  const s = start('http');
  try {
    await sleep(1500);
    s.child.stdin?.end();
    await sleep(1000);
    assert.equal(s.child.exitCode, null);
    const response = await fetch('http://127.0.0.1:3001/nope').catch(() => null);
    assert.equal(response?.status, 404);
    s.child.kill('SIGTERM');
    const result = await s.exited;
    assert.equal(result.code, 0);
  } finally {
    await cleanup(s);
  }
});
