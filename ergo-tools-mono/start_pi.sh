set -a
source apps/mcp/telegram_pi/.env
set +a

WATCHERSTATS_MCP_STORAGE_DIR=watcherstats-mcp-dev pi --no-builtin-tools -e ./apps/mcp/telegram_pi/src/extension.ts
