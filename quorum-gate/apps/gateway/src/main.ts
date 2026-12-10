import { resolve } from 'node:path';
import { createApp } from './app/app';

const host = process.env.HOST ?? 'localhost';
const port = process.env.PORT ? Number(process.env.PORT) : 8080;
const dashboardPath =
  process.env.NODE_ENV === 'production'
    ? resolve(__dirname, '../dashboard/browser')
    : undefined;
const server = createApp({ dashboardPath });

server.listen({ port, host }).catch((error: unknown) => {
  server.log.error(error);
  process.exitCode = 1;
});
