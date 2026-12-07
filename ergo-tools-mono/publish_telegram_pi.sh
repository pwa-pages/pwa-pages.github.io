#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TAG="${1:-beta}"

cd "$ROOT_DIR/dist/apps/mcp/telegram_pi-extension"

echo "Publishing @pebblerye/telegram_pi ($TAG)"

npm pack --dry-run
npm publish --access public --tag "$TAG"
