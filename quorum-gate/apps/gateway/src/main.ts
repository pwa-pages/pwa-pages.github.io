import { resolve } from 'node:path';
import { createApp } from './app/app';
import { configPathFromArgs, loadConfig } from './app/config';

const config = loadConfig(configPathFromArgs(process.argv.slice(2)));
const dashboardPath =
  process.env.NODE_ENV === 'production'
    ? resolve(__dirname, '../dashboard/browser')
    : undefined;
const server = createApp({ dashboardPath, config });

server
  .listen({ port: config.port, host: config.host })
  .catch((error: unknown) => {
    server.log.error(error);
    server.close().catch((closeError: unknown) => server.log.error(closeError));
    process.exitCode = 1;
  });
