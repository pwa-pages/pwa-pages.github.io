#!/usr/bin/env bash
set -euo pipefail

echo "=== Watcherstats MCP ==="
npm dist-tag ls @pebblerye/watcherstats_mcp --prefer-online

echo
echo "=== Telegram Pi ==="
npm dist-tag ls @pebblerye/telegram_pi --prefer-online
