#!/usr/bin/env bash
# Creates .env from .env.example with fresh random secrets.
#   ./tools/setup-env.sh            -> writes .env (refuses to overwrite an existing one)
#   ./tools/setup-env.sh --force    -> overwrites it (existing players keep working only if you
#                                       keep POSTGRES_PASSWORD: see docs/ENVIRONMENT.md)
# The dashboard password is printed once at the end. Store it in a password manager.
set -euo pipefail

cd "$(dirname "$0")/.."

[ -f .env.example ] || { echo ".env.example not found" >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }

if [ -f .env ] && [ "${1:-}" != "--force" ]; then
  echo ".env already exists. Edit it, or run with --force to replace it." >&2
  exit 1
fi

dash_pass="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)"
pg_pass="$(openssl rand -hex 24)"
lk_key="API$(openssl rand -hex 8)"
lk_secret="$(openssl rand -hex 32)"

umask 077
sed \
  -e "s|^DASHBOARD_PASSWORD=.*|DASHBOARD_PASSWORD=${dash_pass}|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${pg_pass}|" \
  -e "s|^LIVEKIT_API_KEY=.*|LIVEKIT_API_KEY=${lk_key}|" \
  -e "s|^LIVEKIT_API_SECRET=.*|LIVEKIT_API_SECRET=${lk_secret}|" \
  .env.example > .env
chmod 600 .env

echo "Wrote .env (permissions 600)."
echo
echo "  Dashboard user:     $(grep '^DASHBOARD_USERNAME=' .env | cut -d= -f2)"
echo "  Dashboard password: ${dash_pass}"
echo
echo "Next: edit PUBLIC_URL (and LIVEKIT_PUB_URL) in .env, then"
echo "  docker compose -f docker-compose.selfhost.yml up -d --build"
