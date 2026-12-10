import type { ConfigurationExport, RpcListener } from './shared-types';

describe('shared management models', () => {
  it('represents a BSC listener with isolated endpoints and quorum settings', () => {
    const listener: RpcListener = {
      id: 'bsc-main',
      slug: 'bsc',
      name: 'BSC Main',
      blockchain: 'bsc',
      enabled: true,
      quorum: 2,
      timeoutMs: 10000,
      endpoints: [
        {
          id: 'primary',
          name: 'Primary',
          url: 'https://primary.example/rpc',
          enabled: true,
          role: 'primary',
        },
        {
          id: 'validator',
          name: 'Validator',
          url: 'https://validator.example/rpc',
          enabled: true,
          role: 'validator',
          authentication: { type: 'bearer', token: 'secret' },
        },
      ],
    };
    const exported: ConfigurationExport = { version: 1, listeners: [listener] };
    expect(exported.listeners[0].endpoints).toHaveLength(2);
    expect(exported.version).toBe(1);
  });
});
