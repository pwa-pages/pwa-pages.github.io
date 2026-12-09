#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

set -a
source apps/mcp/telegram_pi/.env
set +a

# Prepare log directory
umask 077
mkdir -p "$HOME/logs"
chmod 700 "$HOME/logs"

# Pi configuration
export PI_CODING_AGENT_DIR="$HOME/.pi/agent-beta"

# MCP configuration
export MCP_TRANSPORT=stdio
export WATCHERSTATS_MCP_PACKAGE="@pebblerye/watcherstats_mcp@beta"
export WATCHERSTATS_MCP_STORAGE_DIR="$HOME/watcherstats-mcp-beta-test"

# Telegram logging
export TELEGRAM_LOG_LOCATION="$HOME/logs/telegram-beta.log"

# npm configuration
export npm_config_prefer_online=true

: "${TELEGRAM_BOT_TOKEN:?Missing Telegram bot token}"
: "${TELEGRAM_ALLOWED_CHAT_IDS:?Missing Telegram chat IDs}"

exec pi --no-builtin-tools \
  -e npm:@pebblerye/telegram_pi@beta
