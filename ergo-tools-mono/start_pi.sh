#!/usr/bin/env bash
set -euo pipefail

export PI_CODING_AGENT_DIR="$HOME/.pi/agent-beta"

export MCP_TRANSPORT=stdio

export WATCHERSTATS_MCP_PACKAGE="@pebblerye/watcherstats_mcp@beta"

export WATCHERSTATS_MCP_STORAGE_DIR="$HOME/watcherstats-mcp-beta-test"

pi --no-builtin-tools \
  -e npm:@pebblerye/telegram_pi@beta
