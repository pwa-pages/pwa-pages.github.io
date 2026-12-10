# QuorumGate

QuorumGate is a planned lightweight, self-hosted, quorum-based verification
gateway for blockchain APIs. This repository currently contains only the
workspace scaffold and a health endpoint; verification, authentication,
persistence and provider management have not been implemented.

## Workspace

- `apps/gateway`: Fastify API and production dashboard server.
- `apps/dashboard`: Angular standalone application.
- `libs/core`: blockchain-independent verification engine, reserved for future work.
- `libs/adapter-evm`: EVM adapter, reserved for future work.
- `libs/shared-types`: shared interfaces, reserved for future work.

Nx lint rules keep `core` and `shared-types` independent of infrastructure,
frontend projects, external packages and Node built-ins. The adapter may depend
on core and shared types; the gateway may depend on all libraries; the dashboard
may depend on shared types.

## Prerequisites

Node.js 24.15 or later in the 24.x line and npm are recommended. Angular 22 does
not support Node 25; although the scaffold was initially tested with Node 25.1,
use Node 24 for supported development and deployment. Node's built-in SQLite
can be used for future persistence; no database has been configured.

```sh
npm ci
```

## Development

Run these commands in separate terminals:

```sh
./scripts/run-gateway.sh
./scripts/run-dashboard.sh
```

The gateway listens on `http://localhost:8080`; the Angular development server
listens on `http://localhost:4200` and proxies `/api` requests to the gateway.
The scaffold exposes `GET /api/health`.
The scripts can be run from any working directory and forward additional
arguments to the corresponding Nx command.

## Build and verification

```sh
./scripts/build-gateway.sh
./scripts/build-dashboard.sh
npx nx run-many -t test -p gateway dashboard core adapter-evm shared-types
npx nx run-many -t lint -p gateway dashboard core adapter-evm shared-types
npx prettier --check .
```

The gateway Jest target enables Node's experimental VM modules for ESM
dependencies. Nx Cloud and Angular server-side rendering are disabled.

To serve the compiled dashboard from Fastify on port 8080, build both
applications and start the gateway in production mode from the workspace:

```sh
npx nx run-many -t build -p gateway dashboard
NODE_ENV=production node dist/apps/gateway/main.js
```

The dashboard must be present at `dist/apps/dashboard/browser`, alongside
`dist/apps/gateway`. Production serves the dashboard and HTML client routes;
unknown API routes and missing static assets return 404. Set `HOST` or `PORT`
to change the default bind address or port.

See [SECURITY.md](./SECURITY.md) for vulnerability reporting.
