# Staging: staging.sitelenz.online

**A push to `feat/concordium` deploys staging** (`.github/workflows/deploy-staging.yml`). It shares the production VM (`129.213.16.57`) but has its own compose project, directory, database, Redis prefix, port, env file and images.

**Shared with production, so take care:** the machine (2 CPUs, memory, disk), the `alpha` network, the Postgres server, the Redis server and its password, Caddy, and the SSH and GHCR secrets.

| | Staging |
|---|---|
| Directory | `/opt/apps/sitelenz-staging/` |
| Container | `sitelenz-staging-api`, limited to 1 CPU and 2 GB |
| Port | `127.0.0.1:3007` |
| Database | `sitelenz_staging_db` |
| Redis prefix | `sitelenz-staging:` |
| Images | `ghcr.io/opa1/sitelenz-staging-api` and `-migrator`, tag `staging-<12-character sha>` |

**No Algorand payments on staging**, Concordium only (`docs/06-TESTING.md`). An Algorand payment would list staging in the facilitator's public catalog.

## Once, before the first push
Do all of this first: the first push deploys.

### 1. Database
`sitelenz_staging_db` and a user for it must already exist in the shared Postgres. Use a user with no rights on any other database. This runbook does not create them.

### 2. Port and room
```bash
ss -ltnH 'sport = :3007'                     # must print NOTHING (port free)
docker ps -a --format '{{.Names}}\t{{.Ports}}' | grep -c ':3007->'    # must print 0
nproc; free -h; df -h /var/lib/docker
docker network inspect alpha >/dev/null && echo "alpha network ok"
curl -fsS https://api.sitelenz.online/health    # production healthy before we start
```
Continue only if at least 2.5 GB of memory is available and at least 10 GB of disk is free. These are estimates, not measurements on this server.

### 3. Directory
It must belong to the SSH user the workflow uses (`SERVER_USER`).
```bash
sudo mkdir -p /opt/apps/sitelenz-staging
sudo chown <SERVER_USER> /opt/apps/sitelenz-staging
```

### 4. Settings
From your machine, then on the server:
```bash
scp staging/env.example <SERVER_USER>@129.213.16.57:/opt/apps/sitelenz-staging/.env

cd /opt/apps/sitelenz-staging
chmod 600 .env
nano .env                                    # replace every REPLACE value
grep -nE '^[A-Z0-9_]+=(.*REPLACE|$)' .env    # must print nothing
grep -c '^REDIS_KEY_PREFIX=sitelenz-staging$' .env    # must print 1
grep -c '/sitelenz_staging_db$' .env         # must print 1
```
Proof verification needs `CONCORDIUM_AGENT_TOKEN_ID=1597`; add it to an `.env` written before that line was in the template, then recreate the container.

If the host `postgres` or `redis` is not how production reaches them, use the same hosts as production. The workflow never copies or overwrites `.env`.

### 5. Caddy (the one shared change)
Check where the Caddyfile is first; the commands assume Caddy runs under systemd with `/etc/caddy/Caddyfile`. Copy `staging/Caddyfile` to the server's `/tmp/staging.caddy`.
```bash
systemctl status caddy --no-pager | head -5
sudo grep -n "sitelenz" /etc/caddy/Caddyfile    # api block only, no staging block yet
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-staging
sudo tee -a /etc/caddy/Caddyfile < /tmp/staging.caddy
sudo caddy validate --config /etc/caddy/Caddyfile \
  && sudo systemctl reload caddy
# If validation fails: sudo cp /etc/caddy/Caddyfile.before-staging /etc/caddy/Caddyfile
```
The site answers 502 until the first deploy.

## Deploying
Push to `feat/concordium`. The workflow runs:

1. **verify**: install, build, typecheck, tests.
2. **build-and-push**: `linux/amd64` and `linux/arm64`, both targets, then checks both manifests.
3. **deploy**: copies `compose.yml` and `deploy.sh` to the server, then runs `deploy.sh`.

`deploy.sh` pulls both images (aborting if either fails), runs the migrator (aborting before the container is touched if it fails), recreates the container, waits for `http://127.0.0.1:3007/health`, and only then writes `image.env`. Last it removes dangling images.

- Do not run a production deploy at the same time: its `docker image prune -af` can remove staging images that were pulled but not yet running.
- After a healthy deploy, `deploy.sh` removes the older images of `sitelenz-staging-api` and `-migrator` (never with `-f`, never another repository, and never failing the deploy). To roll back, `deploy.sh` pulls the old tag again.
- The deploy does not wait for the build check (`build-check.yml`), which runs on the same push.

## Check from outside
```bash
curl -fsS https://api.sitelenz.online/health
curl -fsS https://staging.sitelenz.online/health            # has a "concordium" block
curl -s -X POST https://staging.sitelenz.online/v1/analyze/technology    # two payment options
curl -s https://staging.sitelenz.online/.well-known/x402 | head -c 600
# The card: asking for compression must change nothing.
URL=https://staging.sitelenz.online/.well-known/agent-card.json
curl -s -H 'Accept-Encoding: identity' $URL | sha256sum
curl -s -H 'Accept-Encoding: gzip, br, zstd' $URL | sha256sum
curl -sD - -o /dev/null -H 'Accept-Encoding: gzip, br, zstd' $URL
```
Repeat with `agent-card.v2.json` in the URL. Every hash must equal the version 2 hash in `agent-card/README.md`, and the headers must show no `content-encoding`. If they differ, a proxy setting (for example a global `encode`) is altering the response: stop, and do not register.

The health check answers even when the Concordium node cannot be reached (`sponsorBalanceCcd` is then null), and it does not test the database or Redis.

## If a deploy fails
- **Pull or migration failed:** the running container was not touched.
- **Health check failed:** the new, unhealthy container is running; `image.env` still names the last healthy tag. Roll back.

## Rollback
```bash
cd /opt/apps/sitelenz-staging
docker logs --tail 100 sitelenz-staging-api
nano image.env          # set IMAGE_TAG to the last healthy staging-<sha>
GHCR_USER=<ghcr user> GHCR_TOKEN=<ghcr token> bash deploy.sh
```
Migrations are not reversed. Before the first healthy deploy there is no `image.env` and nothing to roll back to.

By hand, compose needs the image file named: `docker compose --env-file image.env ps`.

## Removing staging
Stop pushing to the branch (or disable the workflow) first.
```bash
cd /opt/apps/sitelenz-staging && docker compose --env-file image.env down
docker images --format '{{.Repository}}:{{.Tag}}' | grep '^ghcr.io/opa1/sitelenz-staging-' | xargs -r docker rmi
sudo nano /etc/caddy/Caddyfile      # delete the staging block, then validate and reload
```
Staging's Redis keys all start with `sitelenz-staging:`. Its database is left as it is.
