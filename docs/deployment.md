# Deployment

AdControl runs as three Node.js processes (API, workers, web), with PostgreSQL 16 and Redis 7, behind
Nginx. You can deploy it in two ways:

- **Docker Compose** on one host. This is the simplest option: every piece runs in a container.
- **PM2 on a VM**: Node processes under PM2, with Postgres, Redis and Nginx installed on the host or managed elsewhere.

Both ways use the same build output and the same environment variables.

> Never deploy with `META_PROVIDER_MODE=sandbox` or `GOOGLE_ADS_PROVIDER_MODE=sandbox`. The simulator exists for
> development and tests, and the API refuses to start in production with sandbox mode on. Production also needs
> `COOKIE_SECURE=true`, which means HTTPS.

---

## 1. Requirements

| Component | Version | Notes |
|---|---|---|
| Node.js | 22 LTS | only for the PM2 path; the images ship their own |
| pnpm | 10 | `corepack enable` |
| PostgreSQL | 16 | 15+ works |
| Redis | 7 | **`maxmemory-policy noeviction`** (BullMQ queues must not be evicted) and AOF persistence |
| Nginx | 1.24+ | TLS termination and rate limiting |
| Docker / Compose | 24+ / v2 | only for the compose path |

A small brand portfolio runs comfortably on 2 vCPU and 4 GB RAM. Building the web app needs about 2 GB of that.

---

## 2. Environment variables

Copy `.env.example` and fill it in. Every variable is described in that file. The values you must set yourself:

| Variable | How to get it |
|---|---|
| `APP_URL` | the public HTTPS origin, e.g. `https://ads.example.com` (no trailing slash). OAuth redirect URIs are derived from it. |
| `POSTGRES_PASSWORD` / `DATABASE_URL` | a strong random password: `openssl rand -base64 24` |
| `ENCRYPTION_KEY` | `openssl rand -base64 32`. **Back it up separately from database backups**: without it, the stored Meta and Google tokens cannot be decrypted. |
| `ENCRYPTION_KEY_ID` | a short label for the key, e.g. `k1` |
| `META_APP_ID` / `META_APP_SECRET` | see [meta-setup.md](meta-setup.md) |
| `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` (`GOOGLE_ADS_DEVELOPER_TOKEN` optional, sunset by Google) | see [google-ads-setup.md](google-ads-setup.md) |
| AI keys and model IDs (optional) | see [ai-assistant.md](ai-assistant.md) |

Validation:

- At startup, the API and workers validate the environment and stop with a clear message if anything is invalid.
- An empty value counts as unset.
- A provider whose credentials are missing is reported as "not configured" on the **Connections** page and in `/api/system/status`. Nothing is faked.

Secrets live only in the env file or the secret store. They are never sent to the browser. The logger redacts
tokens, client secrets, cookies, CSRF and authorization headers.

---

## 3. Docker Compose

```bash
cp .env.example .env
```

```bash
chmod 600 .env
```

Edit `.env` (set `NODE_ENV=production`, the secrets above and `HTTP_PORT` if 80 is taken). Then:

```bash
docker compose build
```

```bash
docker compose run --rm migrate
```

```bash
docker compose up -d
```

The `migrate` service applies all migrations and the idempotent seed: the three brands and default settings.
Open `APP_URL`. The first visit asks you to create the **owner** account, which can be done only once.

Services:

| Service | Purpose | Port |
|---|---|---|
| `nginx` | reverse proxy, rate limits, security headers | `${HTTP_PORT:-80}` (the only published port) |
| `web` | Next.js standalone server | internal 3000 |
| `api` | Fastify API (`/api/*`) | internal 4000 |
| `workers` | BullMQ workers and schedulers | none |
| `postgres` | database, volume `postgres-data` | internal |
| `redis` | queues, locks, cache, volume `redis-data` | internal |
| `minio` (profile `minio`) | optional S3-compatible creative storage | internal 9000/9001 |
| `backup` (profile `backup`) | one-shot backup job | none |

The compose Nginx listens on plain HTTP. Choose one of these:

- Put it behind a TLS-terminating load balancer or proxy that sets `X-Forwarded-Proto`.
- Use the host Nginx config described in section 5, and set `HTTP_PORT=8080` so the containers stay behind it.

Building behind a TLS-intercepting proxy: pass its CA as a build secret. It is used only during `pnpm install` and
is never written into an image.

```bash
docker build --secret id=build_ca,src=/path/to/ca.crt -f docker/Dockerfile --target api .
```

Upgrading:

```bash
git pull
```

```bash
docker compose build
```

```bash
docker compose run --rm migrate
```

```bash
docker compose up -d
```

Take a backup before every upgrade (section 7): migrations change the schema in place.

---

## 4. PM2 on a VM

1. Install Node 22, pnpm 10 (`corepack enable`), PM2 (`npm i -g pm2`), PostgreSQL 16, Redis 7 and Nginx.
2. Configure Redis with `appendonly yes` and `maxmemory-policy noeviction`.
3. Create the database and user:

   ```bash
   sudo -u postgres psql -c "create user adcontrol with password '…';" -c "create database adcontrol owner adcontrol;"
   ```

4. Put the environment in `/etc/adcontrol/adcontrol.env`, owned by the service user, with mode `600`:

   ```bash
   sudo install -d -m 750 /etc/adcontrol
   ```

   ```bash
   sudo install -m 600 -o adcontrol .env.example /etc/adcontrol/adcontrol.env
   ```

   Here, set `API_HOST=127.0.0.1` and `TRUST_PROXY=true`. Set `STORAGE_LOCAL_DIR` to an absolute path, for example
   `/var/lib/adcontrol/storage`.

5. Deploy (build, migrate, then start or reload PM2), running as the service user from the repository root:

   ```bash
   ./scripts/deploy.sh
   ```

6. Make PM2 start on boot:

   ```bash
   pm2 startup
   ```

   ```bash
   pm2 save
   ```

`deploy/pm2/ecosystem.config.cjs` defines three apps:

| App | Mode | Notes |
|---|---|---|
| `adcontrol-api` | cluster, `ADCONTROL_API_INSTANCES` (default 2) | listens on `127.0.0.1:4000` |
| `adcontrol-workers` | fork, 1 instance | `kill_timeout` 60 s so running jobs can finish |
| `adcontrol-web` | fork | Next.js standalone server on `127.0.0.1:3000` |

Each app reads the env file through `node --env-file`. Set `ADCONTROL_ENV_FILE` to use another path.

---

## 5. Nginx and TLS

Two configs are provided:

- `deploy/nginx/docker.conf`: used by the compose `nginx` service (HTTP).
- `deploy/nginx/adcontrol.conf`: the host config, with TLS, HTTP→HTTPS redirect and HSTS. Edit `server_name`, and
  the upstream ports if they differ.

Both configs set up the following:

- `limit_req` zones: 10 req/min for login, setup and password change; 20 req/s for the rest of the API. The API applies its own rate limits as well.
- Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and HSTS on the TLS config).
- Large creative uploads on `/api/creatives/media`: up to 512 MB, streamed without buffering.
- Long read timeouts for the AI assistant (`/api/ai/`, 180 s).

The host config is not wired to compose. To use it with compose, set `HTTP_PORT=8080` (section 3) and point its
upstreams at that port.

TLS with Let's Encrypt (certbot):

```bash
sudo apt install certbot python3-certbot-nginx
```

```bash
sudo cp deploy/nginx/adcontrol.conf /etc/nginx/sites-available/adcontrol.conf
```

```bash
sudo ln -s /etc/nginx/sites-available/adcontrol.conf /etc/nginx/sites-enabled/
```

Before requesting a certificate, comment out the `listen 443` server block (its certificate files do not exist yet).
Then reload Nginx and request the certificate:

```bash
sudo nginx -t
```

```bash
sudo systemctl reload nginx
```

```bash
sudo certbot certonly --nginx -d ads.example.com
```

Re-enable the 443 block, check that the certificate paths match, then validate and reload again:

```bash
sudo nginx -t
```

```bash
sudo systemctl reload nginx
```

Certbot installs a renewal timer. Check it with:

```bash
sudo certbot renew --dry-run
```

After TLS works, keep `COOKIE_SECURE=true`. The session cookie is then `__Host-adc_session` (Secure, HttpOnly,
SameSite=Lax, Path=/).

---

## 6. Database migrations

Migrations are SQL files in `packages/database/migrations`. Drizzle generates them from the schema. Each one is
applied once, in order, and recorded in `drizzle.__drizzle_migrations`.

| Situation | Command |
|---|---|
| compose | `docker compose run --rm migrate` |
| built API (VM) | `node --env-file=/etc/adcontrol/adcontrol.env apps/api/dist/cli/migrate.js --seed` |
| from source (dev) | `pnpm db:migrate`, then `pnpm db:seed` |
| new migration after a schema change (dev) | `pnpm db:generate`, then review the SQL and commit it |

`--seed` is idempotent. It only inserts the brands and default settings when they are missing, and never
overwrites your edits. The bundled CLI finds the migrations through `MIGRATIONS_DIR` (set in the image) or the
repository layout.

Creating a user from the command line (for recovery, or an extra owner):

```bash
pnpm user:create --email you@company.com --name "Your Name" --role owner
```

With compose:

```bash
docker compose run --rm api node dist/cli/create-user.js --email you@company.com --name "Your Name" --role owner
```

The password is prompted for, or read from `ADCONTROL_NEW_PASSWORD`. It is never passed as an argument.

---

## 7. Backups and restore

`scripts/backup.sh` writes three things:

- a PostgreSQL custom-format dump, which it checks with `pg_restore --list`
- a tarball of local creative storage, when `STORAGE_DIR` is set
- an optional copy of both to S3 (`BACKUP_S3_URI`, using the aws CLI)

It deletes backups older than `BACKUP_RETENTION_DAYS` (default 14).

```bash
docker compose --profile backup run --rm backup
```

On a VM:

```bash
DATABASE_URL=postgres://… STORAGE_DIR=/var/lib/adcontrol/storage BACKUP_DIR=/var/backups/adcontrol ./scripts/backup.sh
```

Cron example (daily at 02:17):

```cron
17 2 * * * cd /opt/adcontrol && docker compose --profile backup run --rm backup >> /var/log/adcontrol-backup.log 2>&1
```

Provider tokens inside a dump stay encrypted. Keep `ENCRYPTION_KEY` in a separate secret store: a dump without its
key still restores, but every Meta and Google connection must then be reconnected. If you use S3 storage for
creatives, protect the bucket with versioning and lifecycle rules instead of the tarball.

**Restore.** Stop the API and workers first, then run the script. It asks you to type `restore`, unless
`RESTORE_CONFIRM=yes` is set.

```bash
docker compose stop api workers
```

```bash
DATABASE_URL=postgres://… ./scripts/restore.sh backups/adcontrol-db-<timestamp>.dump [backups/adcontrol-storage-<timestamp>.tar.gz /var/lib/adcontrol/storage]
```

```bash
docker compose start api workers
```

With compose, `postgres` is not published on the host. Either run the restore inside a container on the compose
network, with `./backups` mounted, or temporarily publish the port.

The restore runs in a single transaction (`--clean --if-exists`), so a failed restore leaves the old data in
place. After a restore, run the migrations again: a dump from an older version is then brought up to date.

---

## 8. Restarting workers

Workers are stateless. Sync jobs hold a Redis lock per ad account, and a lock expires if a worker dies. On
`SIGTERM`, a worker stops taking new jobs and waits up to 60 s for running jobs. A job that is still running then
gets retried by BullMQ. An hourly cleanup marks sync jobs that have not finished after 6 hours as failed, so a
crashed worker never leaves a job "running" in the UI forever.

| Path | Command |
|---|---|
| compose | `docker compose restart workers` |
| PM2 | `pm2 reload adcontrol-workers` |
| all PM2 apps | `pm2 reload deploy/pm2/ecosystem.config.cjs --update-env` |

Restarting is safe at any time. Provider writes are never retried blindly: a create that timed out is reported as
"outcome unknown" instead of being sent again (see [architecture.md](architecture.md)).

The worker settings:

- **Concurrency:** `WORKER_CONCURRENCY` (default 2) sets the concurrency for the Meta and Google sync queues.
- **Dead letters:** jobs that exhaust their retries (5 attempts, exponential backoff from 10 s) are copied to the
  `dead-letter` queue. Failed sync jobs are visible under **Activity log → Sync jobs**, and errors also go to Sentry when it is configured.

**Emergency stop.** The **automation kill switch** (Automations page, or `POST /api/automations/kill-switch`)
stops every automated and AI change immediately. You do not need to stop the workers.

---

## 9. Logs

Every process writes JSON lines (pino) to stdout. Request IDs come from `x-request-id`. Secrets are redacted:
access and refresh tokens, client secrets, cookies, CSRF and authorization headers. URLs are logged with credential
query parameters (`access_token`, `appsecret_proof`, `code`, …) removed, and error messages are scrubbed of token
patterns before they are stored.

| Path | Where | Rotation |
|---|---|---|
| compose | `docker compose logs -f api workers web` | json-file driver, 10 MB × 5 files per container (set in `docker-compose.yml`) |
| PM2 | `logs/` (or `ADCONTROL_LOG_DIR`), `pm2 logs` | install `pm2 install pm2-logrotate`, then e.g. `pm2 set pm2-logrotate:max_size 20M` and `pm2 set pm2-logrotate:retain 10` |
| Nginx | `/var/log/nginx/` | the distribution's logrotate |

`LOG_LEVEL` can be `fatal`, `error`, `warn`, `info` (the default) or `debug`. Provider API calls are also recorded
in the database (pruned after 30 days). Admins can see them under **Activity log → Provider API calls**. URLs are
stored with secrets removed.

To send logs to a central system (Loki, Elastic, CloudWatch…), ship the container or PM2 stdout as JSON. No
application change is needed.

**Error tracking.** Set `SENTRY_DSN` to send unhandled API and worker errors (with secrets scrubbed) to Sentry.

---

## 10. Health checks

| Endpoint | Auth | Meaning |
|---|---|---|
| `GET /api/health/live` | public | the process is up (used by Docker and load balancers) |
| `GET /api/health/ready` | public | database, Redis and storage reachable; 503 otherwise |
| `GET /api/system/status` | analyst+ | readiness, version (`APP_VERSION`), provider configuration, queue counts and the **worker heartbeat** (healthy when seen in the last 2 minutes) |

The workers write a heartbeat to Redis every 30 s, and **Settings → System** shows it. For external
monitoring, alert on:

- `ready` not returning 200
- a stale worker heartbeat (check `/api/system/status`)
- growth of the `dead-letter` queue

The `api` and `web` images have Docker `HEALTHCHECK`s. The workers image has none: watch its heartbeat instead.

---

## 11. Encryption key rotation

1. Generate a new key: `openssl rand -base64 32`.
2. Set it as `ENCRYPTION_KEY` with a new `ENCRYPTION_KEY_ID` (e.g. `k2`), and move the old key to
   `ENCRYPTION_PREVIOUS_KEYS=k1:<old base64 key>`.
3. Restart the API and workers. New tokens are written with `k2`, and old ones still decrypt.
4. Re-encrypt the stored tokens with the new key:
   - compose: `docker compose run --rm api node dist/cli/reencrypt.js`
   - VM: `node --env-file=/etc/adcontrol/adcontrol.env apps/api/dist/cli/reencrypt.js`
5. Remove `ENCRYPTION_PREVIOUS_KEYS` and restart.

Keep the old key until backups taken before the rotation have expired: those backups still need it.

---

## 12. Scaling

- **API:** stateless. Increase `ADCONTROL_API_INSTANCES` (PM2), or run more `api` containers behind Nginx. Sessions are in PostgreSQL.
- **Workers:** you can run several. The per-account lock keeps two workers from syncing the same account at once. Raise `WORKER_CONCURRENCY` with care: provider rate limits matter more than CPU.
- **Database:** `DATABASE_POOL_MAX` per process (default 10). The insights tables are indexed by account and date. Partition `daily_insights` only if it grows past tens of millions of rows.
- **Storage:** switch creatives to S3 or R2 (`STORAGE_DRIVER=s3`) when you run more than one host.
