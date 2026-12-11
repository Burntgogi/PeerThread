#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if [ -x "$DIR/runtime/bin/node" ]; then
  NODE_BIN="$DIR/runtime/bin/node"
elif command -v node >/dev/null 2>&1; then
  NODE_BIN="$(command -v node)"
else
  echo "[PeerThread] Node.js 22.19+ runtime was not found." >&2
  echo "Install Node.js 22.19+ and try again." >&2
  exit 1
fi

if [ ! -f "$DIR/apps/server/dist/main.js" ]; then
  echo "[PeerThread] Build output (apps/server/dist/main.js) is missing." >&2
  echo "Run 'npm ci && npm run setup' first." >&2
  exit 1
fi

exec "$NODE_BIN" "$DIR/apps/server/dist/main.js" --open "$@"
