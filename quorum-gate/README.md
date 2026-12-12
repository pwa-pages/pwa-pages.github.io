# QuorumGate

QuorumGate is a lightweight, self-hosted JSON-RPC gateway. Its BSC handler
forwards approved read-only methods to all enabled endpoints, groups their
validated responses, and returns an original response from a group only when
the configured quorum agrees. It is not a full node or a cryptographically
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
monitoring history for 30 days, cap JSON requests at 1 MiB, batches at 100 entries and upstream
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
`/listeners/:id/history` open its editor and request history. Endpoint
editors are under `/listeners/:id/endpoints/`, and configuration import is at
`/configuration`. These routes support direct links and browser navigation.
The listener list, listener health, and request history refresh every
eight seconds while their respective pages are open.

## Listener management

The management API lives under `/api` and requires
`Authorization: Bearer <token>` (except `/api/health`). It supports:

- `GET /api/blockchains`, `GET /api/listeners`
- `GET /api/metrics` for process event-loop and RPC HTTP timing metrics
- `POST /api/listeners`, `GET|PUT|DELETE /api/listeners/:id`
- `POST /api/listeners/:id/enabled`
- `POST /api/listeners/:id/endpoints`,
  `PUT|DELETE /api/listeners/:id/endpoints/:endpointId`
- `POST /api/listeners/:id/endpoints/:endpointId/test`
- `GET /api/listeners/:id/health` and `/monitoring`
- `GET|POST /api/listeners/export` and `/import`

Listener PUTs and import operations replace listener and endpoint
configuration atomically. Disabled listeners can be saved incomplete. An
enabled listener's quorum must be greater than half of all enabled endpoints
and no greater than their number (for five endpoints, 3, 4, or 5). Failed,
invalid, and timed-out responses never lower this threshold.

The SQLite migration removes legacy endpoint roles without changing listeners,
endpoint enabled states, quorums, or credentials. Existing enabled listeners
whose quorum is no longer valid are flagged in the dashboard and in the
`quorumValid` API field; their RPC calls fail closed until the configuration is
corrected. Other listeners remain manageable.

Exports use version 2 and omit credentials. Version 1 imports explicitly remove
legacy endpoint roles; imports with an invalid active quorum are rejected.
Import preserves saved credentials when listener and endpoint IDs match. If an
export indicates that credentials exist but no matching saved credentials are
available, import is rejected rather than silently removing authentication;
provide credentials in the import or configure the endpoint separately.
Editing a saved credential leaves it in place when its field is blank;
selecting “None” removes it.

The listener URL is `/rpc/<slug>` on the same HTTP port as the management API.
`GET /api/metrics` reports process-lifetime event-loop utilization, sampled
event-loop delay (20 ms resolution), RPC HTTP request counts and durations, and
monitoring queue depth and dropped events. HTTP duration is measured by Fastify
through its response completion hook, not until the client receives the bytes.
Upstream metrics include current active and queued requests, queue capacity,
rejections and cancellations, average and maximum queue wait (including
cancelled queued attempts), and process-lifetime slot utilization. These
measurements do not change the configured concurrency limits.
History `durationMs` measures an individual verification entry and excludes
request parsing before entry processing, diagnostics creation and persistence,
and response transmission. Batch entries have independent verification times;
the HTTP metric covers the entire request instead.
Individual JSON-RPC requests and batches are supported. `maxBatchSize` limits
the number of entries in a batch; empty or oversized batches are rejected.
Entries are verified independently and share the listener deadline and global
upstream concurrency limit. Notifications are processed without a response;
notification-only batches receive HTTP 204.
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
`eth_syncing`, `net_listening`, `net_version`, and `web3_clientVersion`.

All enabled endpoints are eligible to receive the same incoming request. The
global upstream concurrency limit is shared fairly across concurrent RPC
requests; excess endpoints wait for a slot. One overall listener timeout
includes time spent waiting. Except for BSC `eth_blockNumber`, valid responses are normalized using the blockchain handler's rules and grouped
by structural equality. When a group reaches quorum, the response from the
lexicographically smallest endpoint ID in that group is returned unmodified.
After a group reaches quorum, outstanding work is cancelled unless it could
still yield a lower-ID response for deterministic selection. Work is also
cancelled when no group can possibly reach quorum. If no group reaches quorum,
a JSON-RPC verification error is returned.
Monitoring records each group's size and endpoint names, and distinguishes
successful responses, invalid responses, rate limits, HTTP errors, transport failures,
timeouts, cancellation and work not dispatched. Group sizes describe responses
actually received, not cancelled work. Disagreements count valid responses
outside the largest group, even when no quorum is reached; ties are broken
deterministically by endpoint ID. Disagreement does not establish that an endpoint is incorrect.
For BSC `eth_blockNumber`, the handler waits for all endpoints or the deadline,
then selects the quorum-th highest valid hexadecimal height. It returns an
original response for that height, breaking ties by endpoint ID. Errors and
malformed heights do not vote, and the configured quorum is never reduced.
History records the strategy, valid vote count, decision, reported heights,
selected height and number of endpoints at or above it. Exact-response groups
remain separate from height support; different heights are not disagreements.
Height support does not establish agreement on block contents or canonical
identity. Subsequent block requests still use strict equality.
For BSC `eth_getBlockByNumber` and `eth_getBlockByHash`, the handler excludes
the exact `result.size` field from comparison before grouping: upstream
providers have been observed to report different `size` values (from a single
byte to hundreds of thousands of bytes) for the same historical block,
regardless of whether full transactions or only transaction hashes were
requested. `size` is provider-computed encoding metadata, not part of a
block's canonical identity, so it is dropped only from the normalized
comparison copy before grouping; every other field, including nested
properties also named `size` (for example on individual transactions), is
still compared with strict equality. The upstream response actually returned
to the caller, and the one saved to history, is never modified and still
contains each provider's original `size` value. This exclusion is
**not quorum-verified**: the returned block's reported size reflects only the
single provider whose response was selected, not agreement across endpoints.
Detailed group outcomes are unavailable for history recorded before migration.
New history records also retain provider names and, for successful verifications,
the original agreed JSON response. The history screen reveals that response on
demand. Older records cannot show responses that were not saved; provider names
fall back to the current configuration or an unknown-endpoint label. Saved responses may
contain sensitive data and increase the monitoring database size; they follow
the configured monitoring retention period.

Response diagnostics are disabled by default. Enable **Save response diagnostics**
in the listener editor to collect them for successful and failed verifications.
The gateway configuration's `diagnosticResponses` sets the default for legacy
listeners and API-created listeners that omit the setting; explicit listener
settings override it. Open a history entry's details to inspect each endpoint and compare
normalized groups against Group 1. Diagnostics describe only work actually
performed; cancelled or never-dispatched endpoints cannot supply a response.
Differences are informational and do not change the verification decision.
Diagnostics identify any JSON paths excluded from comparison by the
blockchain handler's normalization rules (for example BSC's `result.size`
exclusion) via `excludedPaths`, alongside each endpoint's preserved original
response. This distinguishes an intentionally excluded, provider-reported
value from an actual response disagreement.

Diagnostic records are limited to 128 KiB each and, by default, the newest 100
across all listeners for up to 7 days. Set `diagnosticMaxRecords` and
`diagnosticRetentionDays` to positive integers to configure these limits.
History itself is deleted according to `monitoringRetention`, which may remove
diagnostics sooner. Expiration is applied at startup, hourly, and on diagnostic
retrieval; expired payloads are removed while their history remains.
Responses that exceed the limit, are not JSON, or may contain configured
endpoint credentials are omitted; other oversized diagnostic records may be
omitted entirely. The details screen indicates omissions and comparison limits.
Disabling collection does not erase previously stored diagnostics. The
authenticated management API exposes saved diagnostics and an `available`,
`disabled`, `expired`, or `missing` status on demand at
`GET /api/listeners/:id/history/:recordId/diagnostics`. Older records without
diagnostics are marked missing because their original state cannot be inferred.
Response bodies can
contain sensitive application data even when credentials are not present;
protect management access and the SQLite database accordingly.

Request history distinguishes rejected requests from failed quorum decisions,
and identifies batch entries by a shared batch ID. When diagnostics are enabled,
incoming request and outgoing response payloads are subject to the same storage
and credential-protection limits as endpoint responses. Malformed or unsafe
payloads may be omitted.

State-changing methods, unsupported methods, malformed responses and mismatched JSON-RPC IDs are rejected or excluded from
agreement. Responses are compared structurally: object key ordering is ignored,
array ordering and all values are preserved. Numeric JSON values are accepted
only when they are safe integers. No fields or block references are rewritten
in the upstream response itself or in the response returned to the caller;
only the in-memory comparison copy used for grouping is affected by a
handler's normalization rules (currently BSC's `result.size` exclusion, see
above), and no response is cached. Other latest-state methods are compared exactly, so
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
set of sufficiently many agreeing endpoints can return the same incorrect
result. QuorumGate does not lower thresholds, bypass verification, cache results,
or guarantee chain finality. The initial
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

For an isolated synthetic large-block verification benchmark, run:

```sh
npx esbuild scripts/benchmark-verification.ts --bundle --platform=node --format=cjs \
  --external:jsonc-parser --tsconfig=tsconfig.base.json --outfile="${TMPDIR:-/tmp}/quorumgate-benchmark.cjs"
NODE_PATH="$PWD/node_modules" node "${TMPDIR:-/tmp}/quorumgate-benchmark.cjs" --reuse
```

Omit `--reuse` to time the original text-normalization path. Both modes also
compare complete quorum decisions from the two paths for agreement, mixed
agreement, and rejection. This benchmark uses synthetic data and does not
measure HTTP, SQLite, or a running watcher's throughput.

See [SECURITY.md](./SECURITY.md) for private vulnerability reporting.
