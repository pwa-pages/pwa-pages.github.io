# Rosen Radar Telegram extension

Run Pi with `./start_pi.sh`. Configure `TELEGRAM_BOT_TOKEN` and the
comma-separated `TELEGRAM_ALLOWED_CHAT_IDS`.

Telegram requests are sent directly to the running Pi session. This reuses its
conversation, model, and tools, and avoids creating a Pi session or MCP server
process for each message. The Rosen statistics tools connect once when the Pi
session starts. By default, the extension starts the built MCP server over
stdio; build it first with `./build_mcp.sh`. Set `MCP_TRANSPORT=http` to use
`http://127.0.0.1:3001/mcp` instead, and start that server separately with
`./run_mcp_http.sh`. Set `MCP_TRANSPORT=stdio` to explicitly select stdio.
Other values are rejected.

Because Telegram uses the interactive Pi session, its messages and replies
appear in that conversation and can use the tools available to Pi. Only send
messages from trusted, allowed chats. Requests are declined while Pi is busy,
and replies longer than 4000 characters are truncated.

Polling startup, shutdown, failures, and retryable `getUpdates` errors are logged
to stderr with timestamps. Optionally set `TELEGRAM_LOG_LOCATION` to append the
same sanitized diagnostics to a file. The extension creates missing parent
directories with owner-only permissions and new files with mode `0600`; an
existing file must be a regular file with no group or other permissions.
Logging errors are reported to stderr and never stop the bot. Manage log
rotation and retention externally.

Set the environment variable in the environment that starts Pi, including when
using the published npm package; the path does not depend on the source tree.
For example, use distinct tokens, Pi profiles, MCP storage directories and log
files for the two processes:

```sh
# Development (set the token and allowed chat IDs separately).
export TELEGRAM_LOG_LOCATION="$HOME/.local/state/rosen-telegram/dev/telegram.log"
```

```sh
# Production (set the token and allowed chat IDs separately).
export TELEGRAM_LOG_LOCATION="$HOME/.local/state/rosen-telegram/prod/telegram.log"
```

grammY retries most polling errors internally, including network failures and
server errors (typically after three seconds), and honors Telegram's
`retry_after`. The extension supervises polling if it exits anyway: recoverable
and unknown failures are retried with jittered exponential delays from 5 to 60
seconds, or longer when `retry_after` requires it. Backoff resets after five
minutes of successful `getUpdates` polling. Authorization errors and polling
conflicts are not restarted. Shutdown cancels pending recovery and closes the
bot and MCP client independently; recovery does not restart Pi or reconnect MCP.

Middleware and MCP tool failures are logged separately. Diagnostics include
sanitized error messages, stack frames and nested causes, but never serialize
request payloads or updates. Known credentials, URLs and labelled request data
are redacted; Telegram API errors for content-bearing calls omit their response
text because it may repeat message content. Redaction cannot identify every
unlabelled secret in arbitrary error text, so protect access to logs.

Run focused tests with:

```
node --import tsx --test apps/mcp/telegram_pi/tests/*.test.mjs
```
