#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

set -a
source apps/mcp/telegram_pi/.env
set +a

export PI_CODING_AGENT_DIR="$HOME/.pi/agent-beta"
export MCP_TRANSPORT=stdio
export WATCHERSTATS_MCP_PACKAGE="@pebblerye/watcherstats_mcp@beta"
export WATCHERSTATS_MCP_STORAGE_DIR="$HOME/watcherstats-mcp-beta-test"
export npm_config_prefer_online=true

: "${TELEGRAM_BOT_TOKEN:?Missing Telegram bot token}"
: "${TELEGRAM_ALLOWED_CHAT_IDS:?Missing Telegram chat IDs}"

pi --no-builtin-tools \
  -e npm:@pebblerye/telegram_pi@0.0.1-beta.3
