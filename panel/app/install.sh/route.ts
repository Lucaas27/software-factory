import { NextResponse, type NextRequest } from "next/server";

// `curl -fsSL <panel>/install.sh | sh -s -- <join token> [--host]`
// Installs Bun and Claude Code when missing, downloads the orchestrator from this panel, joins
// it to the factory, and starts it: as a login service on a computer, in the foreground on a host.

export async function GET(request: NextRequest) {
  const panel = new URL(request.url).origin;
  const script = `#!/bin/sh
set -eu
TOKEN="\${1:?usage: install.sh <join token> [--host]}"
MODE="\${2:-}"
PANEL="${panel}"
CONFIG="\${FACTORY_CONFIG_DIR:-$HOME/.config/software-factory}"
DIR="$CONFIG/bin"
mkdir -p "$DIR"

say() { printf '\\033[1m%s\\033[0m\\n' "$*"; }

if ! command -v git >/dev/null 2>&1; then echo "git is required" >&2; exit 1; fi
if ! command -v bun >/dev/null 2>&1; then
  say "Installing Bun"
  curl -fsSL https://bun.sh/install | bash >/dev/null
  export PATH="$HOME/.bun/bin:$PATH"
fi
export PATH="$HOME/.bun/bin:$PATH"
if ! command -v claude >/dev/null 2>&1; then
  say "Installing Claude Code"
  bun add -g @anthropic-ai/claude-code >/dev/null
fi

# A host restarted with the same command is already joined: start it again (the token is spent).
if [ "$MODE" = "--host" ] && [ -f "$CONFIG/config.json" ] && [ -f "$DIR/orchestrator.js" ]; then
  exec bun "$DIR/orchestrator.js" run
fi

say "Downloading the orchestrator"
curl -fsSL -H "Authorization: Bearer $TOKEN" "$PANEL/api/join/bundle?file=orchestrator" -o "$DIR/orchestrator.js"
curl -fsSL -H "Authorization: Bearer $TOKEN" "$PANEL/api/join/bundle?file=mcp" -o "$DIR/mcp-server.js"

if [ "$MODE" = "--host" ]; then
  exec bun "$DIR/orchestrator.js" join "$PANEL" "$TOKEN" --foreground
else
  # Read from the terminal, not the pipe, so the join can ask for a Claude token if it needs one.
  bun "$DIR/orchestrator.js" join "$PANEL" "$TOKEN" </dev/tty
fi
`;
  return new NextResponse(script, { headers: { "content-type": "text/x-shellscript; charset=utf-8", "cache-control": "no-store" } });
}
