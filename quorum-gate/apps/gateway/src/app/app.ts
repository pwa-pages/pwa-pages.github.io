import { extname } from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';

export function createApp(options: { dashboardPath?: string } = {}) {
  const server = Fastify({ logger: true });

  server.get('/api/health', async () => ({ status: 'ok' }));

  if (options.dashboardPath) {
    server.register(fastifyStatic, { root: options.dashboardPath });
    server.setNotFoundHandler((request, reply) => {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const acceptsHtml = request.headers.accept?.includes('text/html');
      if (
        (request.method === 'GET' || request.method === 'HEAD') &&
        acceptsHtml &&
        pathname !== '/api' &&
        !pathname.startsWith('/api/') &&
        !extname(pathname)
      ) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not Found' });
    });
  }

  return server;
}
