#!/usr/bin/env bash
# Runs the app locally: the Vite dev server by default, or the production build with --preview.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONTEND="$ROOT/frontend"

log() { printf '\033[1;36m[start]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[start]\033[0m %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null || fail "Node.js is not installed (brew install node)."

if [[ ! -d "$FRONTEND/node_modules" ]]; then
  log "Installing dependencies..."
  (cd "$FRONTEND" && npm install --no-fund --no-audit)
fi

cd "$FRONTEND"
case "${1:-}" in
  "")
    log "Starting the dev server on http://localhost:5173"
    exec npm run dev -- --strictPort
    ;;
  --preview)
    log "Building..."
    npm run build
    log "Serving the production build on http://localhost:4173"
    exec npm run preview -- --strictPort
    ;;
  *)
    fail "Usage: scripts/start.sh [--preview]"
    ;;
esac
