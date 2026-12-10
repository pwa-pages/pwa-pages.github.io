import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app';

describe('gateway', () => {
  it('serves the health endpoint without the dashboard', async () => {
    const server = createApp();
    try {
      const response = await server.inject({
        method: 'GET',
        url: '/api/health',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
      expect(
        (await server.inject({ method: 'GET', url: '/' })).statusCode,
      ).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('serves the dashboard and client routes without masking API or asset 404s', async () => {
    const dashboardPath = mkdtempSync(join(tmpdir(), 'quorumgate-dashboard-'));
    writeFileSync(join(dashboardPath, 'index.html'), '<h1>QuorumGate</h1>');
    writeFileSync(join(dashboardPath, 'app.js'), 'console.log("app");');
    const server = createApp({ dashboardPath });
    try {
      const root = await server.inject({ method: 'GET', url: '/' });
      expect(root.statusCode).toBe(200);
      expect(root.body).toContain('QuorumGate');
      const route = await server.inject({
        method: 'GET',
        url: '/settings',
        headers: { accept: 'text/html' },
      });
      expect(route.statusCode).toBe(200);
      expect(route.body).toContain('QuorumGate');
      expect(
        (await server.inject({ method: 'GET', url: '/app.js' })).statusCode,
      ).toBe(200);
      expect(
        (await server.inject({ method: 'GET', url: '/missing.js' })).statusCode,
      ).toBe(404);
      expect(
        (
          await server.inject({
            method: 'GET',
            url: '/api/missing',
            headers: { accept: 'text/html' },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await server.close();
      rmSync(dashboardPath, { recursive: true });
    }
  });
});
