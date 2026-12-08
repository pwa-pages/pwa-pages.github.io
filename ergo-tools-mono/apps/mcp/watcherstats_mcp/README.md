# Watcherstats MCP

Watcherstats MCP is a standalone [Model Context Protocol (MCP)](https://modelcontextprotocol.io/)
server that makes cached Rosen Bridge watcher, permit, reward, performance, and
bridge-event data available as tools to MCP-compatible AI agents and
applications. It is intended for watcher operators, Rosen Bridge participants,
and people who want to query this data conversationally or from another MCP
client.

MCP is a standard way for an application to expose tools and context to an AI
agent. An MCP client starts or connects to this server, discovers its tools,
and sends tool calls; the server returns data from its Rosen Bridge data
snapshots. This package is independent of the Telegram Pi extension.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Transport modes](#transport-modes)
- [MCP client integration](#mcp-client-integration)
- [Available MCP tools](#available-mcp-tools)
- [Configuration](#configuration)
- [Persistent storage](#persistent-storage)
- [Logging and troubleshooting](#logging-and-troubleshooting)
- [Security considerations](#security-considerations)
- [Telegram Pi integration](#telegram-pi-integration)
- [Development](#development)
- [License](#license)

## Features

- Provides six MCP tools for network-wide watcher statistics, chain
  performance, address rewards, watcher permits, report performance, and bridge
  events.
- Uses the Model Context Protocol over either stdio or Streamable HTTP.
- Requests Rosen data on startup and refreshes it periodically while the
  download service is idle.
- Persists downloaded service data in a local SQLite database.
- Returns both human-readable JSON text and MCP structured content for tool
  results (the permits tool's text and structured shapes are described below).
- Supports sorting and pagination for bridge events, and UTC date filtering
  for address rewards.

Tool calls read the latest snapshot available to the server. They do not start
their own data refresh, and values can be stale or incomplete if a download has
not completed or the configured data source is unavailable.

## Requirements

- **Node.js 22 or later.** The package does not declare its own `engines` range,
  but its SQLite runtime dependency, `better-sqlite3` 13.2.0, requires Node.js
  22 or later. This does not claim support for every operating system or
  architecture.
- **npm** to run the published package with `npm exec` or `npx`.
- **Network access** to the Rosen data-node endpoint for live data. The
  endpoint defaults to `http://192.168.178.227:9053` and can be changed with
  `WATCHERSTATS_MCP_NODE_URL`. The server may start without access to the
  endpoint, but its results can be unavailable or stale.
- No separately managed SQLite server is required. SQLite is used locally by
  the package through a native Node.js dependency.

## Quick start

For a local MCP client, stdio is the recommended starting point. The command
downloads the current stable npm release on first use and starts the server
process for the client:

```sh
MCP_TRANSPORT=stdio npm exec --yes --package=@pebblerye/watcherstats_mcp@latest -- watcherstats_mcp
```

To set every standalone server option that applies to this run explicitly:

```sh
MCP_TRANSPORT=stdio \
MCP_LOG_LOCATION=./watcherstats-mcp.log \
WATCHERSTATS_MCP_NODE_URL=http://192.168.178.227:9053 \
WATCHERSTATS_MCP_STORAGE_DIR=./data/watcherstats-dev \
npm exec --yes --package=@pebblerye/watcherstats_mcp@latest -- watcherstats_mcp
```

Replace the node URL with the address of the Rosen data node you want to use.
`XDG_DATA_HOME` is not needed here because the explicit storage directory takes
precedence; it only changes the default storage location when
`WATCHERSTATS_MCP_STORAGE_DIR` is unset.

In most MCP clients, you should put the equivalent command in that client's
MCP server configuration rather than run it in a separate terminal. See
[MCP client integration](#mcp-client-integration).

To run the HTTP server instead:

```sh
MCP_TRANSPORT=http npm exec --yes --package=@pebblerye/watcherstats_mcp@latest -- watcherstats_mcp
```

It listens on port `3001` at `/mcp`. The HTTP listener does not restrict its
network interface; review [Security considerations](#security-considerations)
before using it.

## Transport modes

### stdio

Stdio is intended for a client running the server as a child process on the
same machine. The client launches `watcherstats_mcp`, sends MCP messages over
the process's standard input, and reads protocol messages from standard
output. Set `MCP_TRANSPORT=stdio` to select this mode.

The server process stays running while the client is connected. It is normal
for it to appear idle when no tool call is in progress; it is waiting for MCP
requests.

### Streamable HTTP

Streamable HTTP is intended for clients that connect to a separately running
server over HTTP. Set `MCP_TRANSPORT=http` (or leave it unset) and configure
the client to connect to:

```text
http://127.0.0.1:3001/mcp
```

The endpoint is `/mcp` on fixed port `3001`. The server does not provide
environment variables for changing the port or bind address. Although the
example URL uses loopback for a client on the same host, the server calls
`listen(3001)` without a host argument and may accept connections on other
network interfaces, depending on the operating system.

## MCP client integration

### Generic stdio client configuration

For a client configuration that accepts a command, arguments, and environment
variables, use:

```json
{
  "command": "npx",
  "args": [
    "--yes",
    "--package=@pebblerye/watcherstats_mcp@latest",
    "--",
    "watcherstats_mcp"
  ],
  "env": {
    "MCP_TRANSPORT": "stdio"
  }
}
```

The client must launch this command as an MCP stdio server. Do not configure
the server as a standalone JavaScript library or import it into an application.

### Generic Streamable HTTP client configuration

Start the server separately using the HTTP command in [Quick start](#quick-start),
then configure an HTTP-capable MCP client to use this endpoint:

```text
http://127.0.0.1:3001/mcp
```

The exact configuration field names vary by client. Select Streamable HTTP (or
the client's equivalent MCP HTTP transport); do not use the older SSE endpoint
pattern.

For a client with a transport selector and server URL field, the values are:

```text
Transport: Streamable HTTP
Server URL: http://127.0.0.1:3001/mcp
```

### Claude Desktop (stdio)

Claude Desktop uses an `mcpServers` configuration object for local MCP
processes. Add this entry to its MCP configuration file, preserving any
existing server entries:

```json
{
  "mcpServers": {
    "watcherstats": {
      "command": "npx",
      "args": [
        "--yes",
        "--package=@pebblerye/watcherstats_mcp@latest",
        "--",
        "watcherstats_mcp"
      ],
      "env": {
        "MCP_TRANSPORT": "stdio"
      }
    }
  }
}
```

Restart Claude Desktop after editing the configuration. Refer to the
[MCP documentation](https://modelcontextprotocol.io/docs/develop/connect-local-servers)
for current client setup guidance.

Watcherstats MCP can be used without Telegram Pi or any other companion
extension. The MCP client itself is all that is needed.

## Available MCP tools

| Tool | Purpose | Inputs |
|---|---|---|
| `get_watchers_stats` | Latest network-wide watcher and permit statistics, collateral, and value estimates. | None |
| `get_chain_perf` | Latest seven-day eRSN performance rewards grouped by chain. | None |
| `get_address_statistics` | Cached report rewards for one output address, optionally filtered by UTC dates. | Required `address`; optional `startDate`, `endDate`. |
| `get_my_watcher_stats` | Cached permit counts for requested watcher addresses. | Required non-empty `addresses` array. |
| `get_watcher_performance` | Cached monthly report counts for a supported chain. | Required non-empty `chainType`. |
| `get_events` | Cached bridge events, optionally sorted and paginated. | All optional; see details below. |

### `get_watchers_stats`

Returns the latest network-wide `WatchersStats` snapshot. It has no input
parameters and is not specific to a watcher address.

The structured result includes counts such as `chainWatcherCount`,
`chainPermitCount`, `bulkPermitCount`, `triggerPermitCount`, and
`activePermitCount`, plus total watcher and permit counts. It also includes
locked RSN/ERG collateral, configured watcher collateral and permit costs, and
currency-converted values in `watchersAmountsPerCurrency`. The exact chain and
currency keys depend on the snapshot.

Example arguments:

```json
{}
```

The tool returns the snapshot as a JSON object in structured content and as
serialized JSON text. Currency-converted values depend on available price
data. The snapshot has no update timestamp and may be incomplete while data is
being downloaded.

### `get_chain_perf`

Returns the latest cached chain-performance snapshot. It has no input
parameters. The result is an object keyed by supported chain names; each value
has a `chart` number containing the total eRSN reward amount attributed to
that chain over the last seven days. Chains with no matching rewards are
reported with `chart: 0`.

Example arguments and response:

```json
{}
```

```json
{
  "Ergo": {
    "chart": 2
  },
  "Cardano": {
    "chart": 0
  }
}
```

The amount is a token reward total, not a transaction count, watcher count, or
fiat value. To estimate an average reward per watcher, divide a chain's
`chart` value by that same chain's `chainWatcherCount` from
`get_watchers_stats`. This is only an estimate: the watcher count is a current
snapshot and may have changed during the seven-day reporting period.

### `get_address_statistics`

Returns cached reward inputs whose output address exactly matches the requested
address. Each result entry contains `inputDate` as an ISO 8601 UTC timestamp
and `amount` in whole token units. It is an individual report reward, not an
account balance, weekly chart, or currency value. The address itself is not
repeated in each entry.

| Parameter | Type and validation | Required |
|---|---|---|
| `address` | String. No additional length or format validation is applied. | Yes |
| `startDate` | Optional ISO date string, `YYYY-MM-DD`; includes rewards on that UTC date. | No |
| `endDate` | Optional ISO date string, `YYYY-MM-DD`; includes rewards on that UTC date. | No |

If both dates are supplied, `startDate` must be on or before `endDate`. Either
date may be omitted. Without dates, all cached rewards for that address are
returned.

Example arguments:

```json
{
  "address": "YOUR_WATCHER_ADDRESS",
  "startDate": "2025-10-01",
  "endDate": "2025-10-31"
}
```

Example structured result:

```json
{
  "rewards": [
    {
      "inputDate": "2025-10-19T22:00:50.657Z",
      "amount": 4.252
    }
  ]
}
```

The text content is the JSON rewards array; structured content wraps that same
array in `rewards`. An empty array means no matching rewards are currently
cached. The tool does not request a data refresh.

### `get_my_watcher_stats`

Filters the latest cached permits snapshot to the supplied watcher addresses.
Each returned entry contains only `address`, `chainType`, `permitCount`, and
`activePermitCount`.

| Parameter | Type and validation | Required |
|---|---|---|
| `addresses` | Array of strings with at least one entry. Each string is trimmed and must not be empty after trimming. | Yes |

Example arguments:

```json
{
  "addresses": [
    "YOUR_ERGO_WATCHER_ADDRESS",
    "YOUR_CARDANO_WATCHER_ADDRESS"
  ]
}
```

Example structured result:

```json
{
  "permits": [
    {
      "address": "YOUR_ERGO_WATCHER_ADDRESS",
      "chainType": "Ergo",
      "permitCount": 2,
      "activePermitCount": 1
    }
  ]
}
```

The text content is the selected permits array; structured content wraps it in
`permits`. A requested address with no cached permits is omitted. An empty
array means no permits matched. The tool does not request a refresh, and
available cached addresses may be limited to those previously processed.

### `get_watcher_performance`

Returns the cached monthly report-count breakdown for one supported chain.
Only chain types with a configured report-trigger address are supported
(examples include `Ergo` and `Cardano`).

| Parameter | Type and validation | Required |
|---|---|---|
| `chainType` | String, trimmed, and non-empty. It must match a supported chain type. | Yes |

Example arguments:

```json
{
  "chainType": "Ergo"
}
```

The structured result has the shape
`{"watcherPerformances":{"Ergo":{"MONTH":[{"address":"...","reports":12}]}}}`.
The month keys and watcher entries come from the cached report snapshot; report
entries may include an address record and its `reports` count. If the chain
has no cached reports, its value is an empty object. Counts can be incomplete
if report downloads fail. The tool does not request a refresh.

### `get_events`

Returns cached bridge event/transaction data. It removes the event `id`,
source and destination addresses, and source and destination token IDs from
each returned event.
If the initial refresh fails and there are no cached events, the tool reports
that events are unavailable rather than returning an empty result. Existing
snapshots remain available during later refresh failures.

| Parameter | Type and validation | Required |
|---|---|---|
| `sortBy` | One of `amount`, `amountUSD`, `amountEUR`, `bridgeFee`, `networkFee`, or `date`. If omitted, preserve snapshot order. | No |
| `sortOrder` | `asc` or `desc`; requires `sortBy`. Defaults to ascending when sorting. | No |
| `offset` | Integer from `0` through `Number.MAX_SAFE_INTEGER`. Defaults to `0` when paging. | No |
| `limit` | Integer from `1` through `Number.MAX_SAFE_INTEGER`. Omit to return all remaining events. | No |

Sorting happens before pagination. Equal sort values retain their original
order. Null amount/fee values sort last in either direction. Dates sort
chronologically; invalid values in the selected sort field produce a tool
error.

Example arguments:

```json
{
  "sortBy": "date",
  "sortOrder": "desc",
  "offset": 0,
  "limit": 20
}
```

The result contains an `events` array. Event fields include `amount`,
`bridgeFee`, `networkFee`, `amountUSD`, `amountEUR`, and `date` when available;
other non-identifier fields from the event snapshot may also be present. Token
amounts and fees use source-token display units. USD/EUR values are estimates
and may be unavailable.

When either `offset` or `limit` is supplied, the result also contains
`pagination`: `total` (number of cached events before paging), `offset`,
`limit` (or `null` if omitted), and `hasMore`. The text and structured content
contain the same JSON object. The tool does not request a refresh.

## Configuration

The standalone server reads the following environment variables:

| Variable | Description | Default | Required | Example |
|---|---|---|---|---|
| `MCP_TRANSPORT` | Selects the transport. The exact value `stdio` selects stdio; unset selects HTTP. Any other value also falls through to HTTP. | HTTP | No | `stdio` |
| `MCP_LOG_LOCATION` | Pino log destination file path. | Stdio: `/tmp/rosen-mcp.log`. HTTP: standard output. | No | `./watcherstats-mcp.log` |
| `WATCHERSTATS_MCP_NODE_URL` | Rosen data-node endpoint used for requests. | `http://192.168.178.227:9053` | No | `http://localhost:9053` |
| `WATCHERSTATS_MCP_STORAGE_DIR` | Directory in which the SQLite database is stored. | Platform data directory from `env-paths` for `watcherstats-mcp`. | No | `./data/watcherstats-dev` |
| `XDG_DATA_HOME` | On Linux, changes the `env-paths` data-directory base when `WATCHERSTATS_MCP_STORAGE_DIR` is unset. | `~/.local/share` on Linux if unset. | No | `~/.local/share` |

The HTTP port (`3001`), route (`/mcp`), and listener host are fixed in the
implementation; there are no supported environment variables for changing
them. Set `WATCHERSTATS_MCP_NODE_URL` to use a different Rosen data-node
endpoint.

`XDG_DATA_HOME` is used indirectly by the storage path helper. On Linux, with
no storage override, the database path is:

```text
$XDG_DATA_HOME/watcherstats-mcp-nodejs/watcherstats-mcp.sqlite
```

If `XDG_DATA_HOME` is unset, the base is `~/.local/share`. On macOS and Windows
the helper uses the platform's application-data directory instead.

The Telegram Pi companion has its own settings, including
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_CHAT_IDS`, and
`WATCHERSTATS_MCP_PACKAGE`. Those variables configure the companion extension;
they are not read as standalone Watcherstats MCP server settings.

## Persistent storage

The server uses `better-sqlite3` to persist service data in
`watcherstats-mcp.sqlite`. The database stores downloaded/cached Rosen data
used by the service, including watcher reward inputs, performance and event
transactions, permit and report records, address/open-box data, downloads, and
download status. MCP tool result snapshots are held in memory while the
process runs and are populated by the service's data events.

By default, the database is placed in the platform data directory returned by
`env-paths('watcherstats-mcp').data`. On Linux this is
`$XDG_DATA_HOME/watcherstats-mcp-nodejs` or, when `XDG_DATA_HOME` is unset,
`~/.local/share/watcherstats-mcp-nodejs`. The database filename is
`watcherstats-mcp.sqlite`.

Set `WATCHERSTATS_MCP_STORAGE_DIR` to use another directory. For example, to
keep development and production databases separate, give each process a
different directory:

```sh
WATCHERSTATS_MCP_STORAGE_DIR=./data/watcherstats-dev MCP_TRANSPORT=stdio npm exec --yes --package=@pebblerye/watcherstats_mcp@latest -- watcherstats_mcp
```

```sh
WATCHERSTATS_MCP_STORAGE_DIR=./data/watcherstats-prod MCP_TRANSPORT=stdio npm exec --yes --package=@pebblerye/watcherstats_mcp@latest -- watcherstats_mcp
```

Data remains in SQLite after the server exits and is available when it is
restarted with the same storage directory. Tool snapshots still need to be
populated during startup; until then, tools may report that data is not
available yet. The database uses SQLite WAL mode. For backups, stop the server
cleanly before copying the database, or use a SQLite-aware backup method that
accounts for the WAL files. Keep backups private because cached records may
include public blockchain addresses and transaction data.

The current SQLite storage implementation does not automatically import data
from older JSON storage files. Keep a backup of any previous storage before
switching implementations; do not assume those files have been migrated.

## Logging and troubleshooting

- In stdio mode, the default Pino log file is `/tmp/rosen-mcp.log`. Set
  `MCP_LOG_LOCATION` to choose another destination.
- In HTTP mode, Pino logs go to standard output by default. `MCP_LOG_LOCATION`
  can redirect them to a file.
- `console.log`, `console.info`, and `console.debug` are routed through Pino in
  stdio mode. Errors written with `console.error` go to standard error.
- **Keep stdout reserved for MCP protocol messages in stdio mode.** Do not add
  shell banners, debug prints, or other output to stdout; it can prevent the
  client from parsing the protocol.

Common issues:

- **The process starts but appears idle:** This is expected when using stdio.
  The process waits for requests from its MCP client. Check the client logs
  and that it launched the server with `MCP_TRANSPORT=stdio`.
- **A tool reports data is not available yet:** The initial data request may
  still be running, or the configured Rosen endpoint may be unreachable. Check
  server logs and network access, then retry after the refresh completes.
- **The HTTP client cannot connect:** Confirm the server is running, the
  client uses `http://127.0.0.1:3001/mcp`, and local firewall or network rules
  permit the connection. The server does not use a configurable port.
- **The stdio client fails during startup:** Verify Node.js 22 or later is
  installed, npm can fetch the package, and the configured log/storage paths
  are writable. Native `better-sqlite3` installation must also be supported
  by the platform.
- **A tool returns old or incomplete data:** Tools read cached snapshots; they
  do not initiate an on-demand refresh. The background refresh runs
  periodically while the data service is not busy.

## Security considerations

- **HTTP has no application-level authentication or authorization.** The
  listener uses fixed port `3001`, has no configurable bind address, and calls
  `listen` without restricting itself to loopback. Do not expose it directly
  to an untrusted network. Use stdio for same-machine clients, or protect HTTP
  access with appropriate network controls.
- **HTTP is not configured with TLS.** If clients connect across a network,
  provide a suitably secured network path and do not send sensitive data over
  an untrusted connection.
- **The database is local and unencrypted by this application.** Restrict
  access to the storage directory and protect database backups.
- **Tool inputs and outputs may contain blockchain addresses or transaction
  data.** Only connect trusted clients and consider the data handling policies
  of the MCP client and AI service you use.
- **The server fetches data from the endpoint configured in its source.** That
  endpoint is not configurable through the documented environment variables;
  review the source and network trust requirements before deploying it in a
  different environment.

## Telegram Pi integration

[`@pebblerye/telegram_pi`](../telegram_pi/) is an optional companion package
that uses Watcherstats MCP. By default, the extension starts the MCP package
as a stdio subprocess and manages the connection itself, so no separate MCP
client configuration is needed in that setup. It can alternatively connect to
the local HTTP endpoint when configured for HTTP; in that case, start the MCP
server separately. Watcherstats MCP remains usable on its own without Telegram
Pi.

## Development

These instructions are for contributors working from the monorepo, not for
normal npm package use.

From the monorepo root:

```sh
npm ci
npx nx build watcherstats_mcp
npx nx test watcherstats_mcp
```

The Nx build bundles the Node.js application, copies the MCP tool description
assets, and writes the output under `dist/apps/mcp/watcherstats_mcp`. The test
target runs the package's Node.js tests with `tsx`.

To run the Nx development server in stdio mode:

```sh
MCP_TRANSPORT=stdio npx nx serve watcherstats_mcp
```

The `serve` target builds the app before launching it. With `MCP_TRANSPORT`
unset, the application starts in HTTP mode instead.

## License

MIT. See the [package metadata](./package.json).