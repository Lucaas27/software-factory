#!/bin/sh
# Runs the factory on this server with Docker: the panel, an orchestrator, and HTTPS.
# First run asks for your domain and GitHub login and writes .env; later runs update and restart.
set -eu
cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required: https://docs.docker.com/engine/install/" >&2
  exit 1
fi

if [ ! -f .env ]; then
  printf "Domain for the panel (its DNS must point at this server): "
  read -r DOMAIN
  printf "Your GitHub login (more than one? separate with commas): "
  read -r LOGINS
  TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  umask 077
  printf 'DOMAIN=%s\nFACTORY_OWNER_LOGINS=%s\nFACTORY_BOOTSTRAP_TOKEN=%s\n' "$DOMAIN" "$LOGINS" "$TOKEN" > .env
  echo "Wrote .env"
fi

[ -d .git ] && git pull --ff-only || true
docker compose up -d --build
. ./.env
echo
echo "Open https://$DOMAIN and follow the setup. The orchestrator here joins by itself when you finish."
