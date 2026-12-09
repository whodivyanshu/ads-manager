#!/usr/bin/env bash
# Build and (re)start AdControl with PM2 on a VM. Run from the repository root as the service user.
#   ADCONTROL_ENV_FILE=/etc/adcontrol/adcontrol.env ./scripts/deploy.sh
set -euo pipefail

ENV_FILE="${ADCONTROL_ENV_FILE:-/etc/adcontrol/adcontrol.env}"
[ -r "$ENV_FILE" ] || { echo "Environment file $ENV_FILE not found (copy .env.example and fill it in)" >&2; exit 1; }
cd "$(dirname "$0")/.."

echo "→ installing dependencies"
pnpm install --frozen-lockfile

echo "→ building api, workers and web"
pnpm --filter @adcontrol/api build
pnpm --filter @adcontrol/workers build
API_INTERNAL_URL="${API_INTERNAL_URL:-http://127.0.0.1:4000}" pnpm --filter @adcontrol/web build
# The standalone server needs the static assets and public files next to it.
rm -rf apps/web/.next/standalone/apps/web/.next/static apps/web/.next/standalone/apps/web/public
cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
cp -r apps/web/public apps/web/.next/standalone/apps/web/public

echo "→ applying database migrations"
node --env-file="$ENV_FILE" apps/api/dist/cli/migrate.js --seed

echo "→ (re)loading PM2 processes"
mkdir -p logs
ADCONTROL_ENV_FILE="$ENV_FILE" pm2 startOrReload deploy/pm2/ecosystem.config.cjs --update-env
pm2 save

echo "→ waiting for the API"
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:4000/api/health/ready > /dev/null; then echo "✔ deployed"; exit 0; fi
  sleep 2
done
echo "✖ API did not become ready; check: pm2 logs adcontrol-api" >&2
exit 1
