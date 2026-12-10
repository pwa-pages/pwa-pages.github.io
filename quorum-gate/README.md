# QuorumGate

QuorumGate is a lightweight, self-hosted JSON-RPC gateway. Its BSC handler
forwards approved read-only methods to a configured primary and validators,
compares validated responses, and returns the original primary response only
when the configured quorum agrees. It is not a full node or a cryptographically
verified light client.

## Architecture

- `apps/gateway`: one Fastify server for `/rpc/:listenerSlug`, the management
  REST API, and production dashboard assets.
- `apps/dashboard`: Angular management dashboard; it uses relative `/api`
  requests and polls monitoring data.
- `libs/shared-types`: DTOs shared between the browser and server.
- `libs/core`: strict JSON tree/path utilities, deterministic comparison and
  infrastructure-independent quorum decisions.
- `libs/blockchain`: blockchain-independent JSON-RPC contracts and handler registry.
- `libs/blockchain-bsc`: the BSC JSON-RPC handler. BSC is the only supported
  blockchain.
- `apps/gateway/src/app/repository.ts`: prepared SQLite statements and a
  versioned migration, using Node's built-in `node:sqlite` module.

Each listener has independent endpoints, quorum and timeout configuration.
Runtime listener configuration is saved transactionally in SQLite and an
immutable in-memory snapshot is used for each in-flight RPC request. Monitoring
is queued separately and never changes a verification decision.

## Prerequisites and setup

Use Node.js 24.15+ in the 24.x line and npm. The gateway uses Node's built-in
SQLite API; Node may display its experimental-module warning depending on the
release.

```sh
npm ci
```

Set a high-entropy management bearer token using either
`managementApi.bearerToken` in `quorumgate.json`, or the
`QUORUMGATE_API_TOKEN` environment variable. Configured tokens must contain at
least 32 characters. The committed default has no token, so management
requests return HTTP 503 until authentication is configured.

```sh
export QUORUMGATE_API_TOKEN="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))')"
```

Edit [quorumgate.json](./quorumgate.json) or start with another file:

```sh
npx nx serve gateway --args="--config ./quorumgate.example.json"
```

The supported settings and example values are in
[quorumgate.example.json](./quorumgate.example.json). Defaults bind to
`localhost:8080`, store SQLite data in `./data/quorumgate.sqlite`, retain
monitoring history for 30 days, cap JSON requests at 1 MiB and upstream
responses at 4 MiB, and cap concurrent upstream requests at 32.
Relative database paths are resolved relative to the selected configuration
file. Invalid/unknown settings fail startup. `--config` may be supplied once.

The gateway API is available at `http://localhost:8080`. In another terminal,
run the Angular development server:

```sh
npx nx serve dashboard
```

It listens on port 4200 and proxies `/api` requests to the gateway. Enter the
management token in the dashboard; it is kept in tab-scoped session storage.
Dashboard screens have their own routes: `/` lists listeners, `/listeners/new`
creates one, `/listeners/:id` manages it, and `/listeners/:id/edit` and
`/listeners/:id/history` open its editor and verification history. Endpoint
editors are under `/listeners/:id/endpoints/`, and configuration import is at
`/configuration`. These routes support direct links and browser navigation.
The listener list, listener health, and verification history refresh every
eight seconds while their respective pages are open.

## Listener management

The management API lives under `/api` and requires
`Authorization: Bearer <token>` (except `/api/health`). It supports:

- `GET /api/blockchains`, `GET /api/listeners`
- `POST /api/listeners`, `GET|PUT|DELETE /api/listeners/:id`
- `POST /api/listeners/:id/enabled`
- `POST /api/listeners/:id/primary`
- `POST /api/listeners/:id/endpoints`,
  `PUT|DELETE /api/listeners/:id/endpoints/:endpointId`
- `POST /api/listeners/:id/endpoints/:endpointId/test`
- `GET /api/listeners/:id/health` and `/monitoring`
- `GET|POST /api/listeners/export` and `/import`

Listener PUTs and import operations replace listener and endpoint
configuration atomically. Disabled listeners can be saved incomplete, but an
enabled listener must have exactly one enabled primary and a quorum no greater
than the number of enabled endpoints. Upstream endpoint credentials are never
returned by normal API responses or exports. Editing a saved credential leaves
it in place when its field is blank; selecting “None” removes it.

The listener URL is `/rpc/<slug>` on the same HTTP port as the management API.
Only BSC is currently supported. The BSC handler is selected by the listener's
`blockchain` identifier; endpoint selection and request parameters are never
rewritten. Its approved methods are:

`eth_blockNumber`, `eth_call`, `eth_chainId`, `eth_estimateGas`,
`eth_gasPrice`, `eth_getBalance`, `eth_getBlockByHash`,
`eth_getBlockByNumber`, `eth_getBlockTransactionCountByHash`,
`eth_getBlockTransactionCountByNumber`, `eth_getCode`, `eth_getLogs`,
`eth_getProof`, `eth_getStorageAt`,
`eth_getTransactionByBlockHashAndIndex`,
`eth_getTransactionByBlockNumberAndIndex`, `eth_getTransactionByHash`,
`eth_getTransactionCount`, `eth_getTransactionReceipt`,
`eth_getUncleByBlockHashAndIndex`, `eth_getUncleByBlockNumberAndIndex`,
`eth_getUncleCountByBlockHash`, `eth_getUncleCountByBlockNumber`,
`net_listening`, `net_version`, and `web3_clientVersion`.

Notifications, batch requests, state-changing methods, unsupported methods,
malformed responses and mismatched JSON-RPC IDs are rejected or excluded from
agreement. Responses are compared structurally: object key ordering is ignored,
array ordering and all values are preserved. Numeric JSON values are accepted
only when they are safe integers. No fields or block references are rewritten,
and no response is cached. Latest-state methods are compared exactly, so
concurrent head changes can cause a conservative quorum failure.

## Network and storage security

By default, upstream requests to private, loopback, link-local, reserved and
documentation address ranges are blocked. To permit locally operated nodes,
an administrator must explicitly set
`managementApi.allowPrivateUpstreams` to `true`. DNS results are checked and
the selected validated address is pinned for the connection; each redirect is
resolved and checked again. Redirects are limited to three hops, and
credentials are not forwarded across origins.

The bearer token and optional upstream credentials are stored in plaintext in
the JSON configuration and SQLite database. Restrict filesystem access and
protect backups. The built-in listener is plain HTTP; use a trusted TLS
terminator and network controls when exposing the dashboard or API beyond
localhost. Avoid exposing the management API to untrusted networks.

Quorum agreement is not a cryptographic proof of correctness. A compromised
primary and sufficiently many agreeing validators can return the same
incorrect result. QuorumGate does not switch primaries, lower thresholds,
perform failover, cache results, or guarantee chain finality. The initial
automated tests use simulated upstreams; live public-provider compatibility has
not been tested.

## Build, tests and lint

```sh
npx nx run-many -t build -p gateway dashboard --parallel=1
npx nx run-many -t test -p gateway core blockchain blockchain-bsc shared-types dashboard --parallel=1
npx nx run-many -t lint -p gateway core blockchain blockchain-bsc shared-types dashboard --parallel=1
npx prettier --check .
```

Production serves the compiled dashboard from Fastify on the same port:

```sh
npx nx run-many -t build -p gateway dashboard --parallel=1
NODE_ENV=production node dist/apps/gateway/main.js --config ./quorumgate.json
```

See [SECURITY.md](./SECURITY.md) for private vulnerability reporting.
