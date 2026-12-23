#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${OAS_PORT:-18765}"
URL="http://127.0.0.1:${PORT}"

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 Node.js 22.5+"
  exit 1
fi

if ! curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  mkdir -p "${REPO_ROOT}/runtime"
  OAS_PORT="${PORT}" nohup node --no-warnings "${REPO_ROOT}/src/server.mjs" >"${REPO_ROOT}/runtime/server.log" 2>&1 &
  for _ in $(seq 1 20); do
    sleep 0.25
    if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
      break
    fi
  done
fi

if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args "--app=${URL}" "--user-data-dir=${REPO_ROOT}/runtime/desktop-app-profile"
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  open -na "Microsoft Edge" --args "--app=${URL}" "--user-data-dir=${REPO_ROOT}/runtime/desktop-app-profile"
else
  open "${URL}"
fi
