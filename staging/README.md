# Staging: staging.sitelenz.online

Daniel reviews and runs these. Nothing here runs from CI. It shares the production VM (`129.213.16.57`) but has its own compose project, directory, database, role, Redis prefix, port, env file and images.

**Shared with production, so take care:** the machine (CPU, memory, disk), the `alpha` network, the Postgres server, the Redis server and Caddy.

**Stop at the first command that fails or prints something unexpected.** Run no command from `deploy/`.

## Before you start
- The build check (`.github/workflows/build-check.yml`) must have passed for the commit you deploy.
- Have ready: a Testnet Algorand address, a separate Groq API key, Cloudinary credentials, the Redis password, Account A and B addresses and keys (testnet).
- Do not push or merge to `main` while building (a production deploy prunes unused images).
- A public staging origin with Algorand testnet payments will be listed in the facilitator's discovery catalog. Make an Algorand payment there only if that is acceptable.

## 1. On your machine: make the source archive
```bash
git switch feat/concordium
git status --short                      # must print nothing
SHA=$(git rev-parse --short HEAD); echo $SHA
git -c core.autocrlf=false archive --format=tar.gz -o ../sitelenz-staging-$SHA.tar.gz HEAD
sha256sum agent-card/sitelenz.agent-card.json
scp ../sitelenz-staging-$SHA.tar.gz <user>@129.213.16.57:/tmp/
```

## 2. On the server: check the port and the room
```bash
ssh <user>@129.213.16.57
ss -ltnH 'sport = :3012'                # must print NOTHING (port free)
docker ps -a --format '{{.Names}}\t{{.Ports}}' | grep -c 3012    # must print 0
nproc; free -h; df -h /var/lib/docker   # see "Sizing" below
docker stats --no-stream
docker network inspect alpha >/dev/null && echo "alpha network ok"
curl -fsS https://api.sitelenz.online/health    # production healthy before we start
```
If 3012 is taken, pick another free port and use it in `.env` (step 6) and the Caddy block.

**Sizing.** The defaults are 1 CPU and 2 GB, with one analysis at a time. Continue only if at least 2.5 GB of memory is available and at least 15 GB of disk is free. These are estimates, not measurements on this server.

## 3. Unpack
```bash
SHA=<the value from step 1>
sudo mkdir -p /opt/apps/sitelenz-staging && sudo chown "$USER" /opt/apps/sitelenz-staging
cd /opt/apps/sitelenz-staging
mkdir -p src/$SHA && tar -xzf /tmp/sitelenz-staging-$SHA.tar.gz -C src/$SHA
sha256sum src/$SHA/agent-card/sitelenz.agent-card.json    # same as on your machine
cp src/$SHA/staging/compose.yml .
```

## 4. Database and role
The role owns only the staging database.
```bash
docker ps --format '{{.Names}}\t{{.Image}}' | grep -i postgres
PG=<container name from the line above>
PGADMIN=$(docker exec "$PG" printenv POSTGRES_USER); PGADMIN=${PGADMIN:-postgres}
docker exec "$PG" psql -U "$PGADMIN" -d postgres -Atc "show server_version"
docker exec "$PG" psql -U "$PGADMIN" -d postgres -Atc \
  "select datname from pg_database; select rolname from pg_roles where rolname='sitelenz_staging'"
# Neither a sitelenz_staging database nor role may exist yet.

DB_PW=$(openssl rand -hex 24)
printf "CREATE ROLE sitelenz_staging LOGIN PASSWORD '%s' NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 20;\nCREATE DATABASE sitelenz_staging OWNER sitelenz_staging;\nREVOKE ALL ON DATABASE sitelenz_staging FROM PUBLIC;\n" "$DB_PW" \
  | docker exec -i "$PG" psql -U "$PGADMIN" -d postgres -v ON_ERROR_STOP=1

# Read-only check against production: both must print f.
docker exec "$PG" psql -U "$PGADMIN" -d sitelenz_db -Atc \
  "select has_table_privilege('sitelenz_staging','analyze_jobs','select'), has_schema_privilege('sitelenz_staging','public','create')"
```
If either prints `t`, stop. By Postgres default the new role can still *connect* to other databases, without rights on their tables. Removing that would mean changing the production database's permissions, which this plan does not do.

## 5. App settings
```bash
cd /opt/apps/sitelenz-staging
( umask 077; cp src/$SHA/staging/env.example app.env )
chmod 600 app.env
printf 'DATABASE_URL=postgresql://sitelenz_staging:%s@postgres:5432/sitelenz_staging\nWEBHOOK_SECRET=%s\n' \
  "$DB_PW" "$(openssl rand -hex 32)" >> app.env
unset DB_PW
nano app.env                            # fill every blank and REPLACE value
grep -nE '^[A-Z0-9_]+=$|REPLACE' app.env    # only CONCORDIUM_AGENT_TOKEN_ID= may remain
grep -c '^REDIS_KEY_PREFIX=sitelenz-staging$' app.env    # must print 1
```
If the `DATABASE_URL` host `postgres` is not how production reaches Postgres, use the same host as production does.

## 6. Build and protect the images
Production runs `docker image prune -af` on each deploy, which removes every image no container uses. A stopped container keeps each staging image.
```bash
cd /opt/apps/sitelenz-staging/src/$SHA
nice docker build --target production -t sitelenz-staging-api:$SHA . \
  && docker create --name sitelenz-staging-keep-api-$SHA sitelenz-staging-api:$SHA
nice docker build --target migrator -t sitelenz-staging-migrator:$SHA . \
  && docker create --name sitelenz-staging-keep-migrator-$SHA sitelenz-staging-migrator:$SHA
docker images | grep sitelenz-staging   # two images
cd /opt/apps/sitelenz-staging
printf 'IMAGE_TAG=%s\nSTAGING_PORT=3012\nSTAGING_CPUS=1.0\nSTAGING_MEM_LIMIT=2g\n' "$SHA" > .env
```
`nice` lowers only the client's priority; the build itself still competes with production, so do it at a quiet time.

## 7. Migrate, then start
```bash
cd /opt/apps/sitelenz-staging
docker run --rm --network alpha --env-file app.env sitelenz-staging-migrator:$SHA
# The first lines must name the database "sitelenz_staging". All migrations apply.
docker compose -p sitelenz-staging config --services      # only sitelenz-staging-api
docker compose -p sitelenz-staging up -d
sleep 15; docker ps --filter name=sitelenz-staging-api
curl -fsS http://127.0.0.1:3012/health
docker logs --tail 50 sitelenz-staging-api
curl -fsS https://api.sitelenz.online/health    # production still healthy
```

## 8. Caddy (the one shared change)
Check where the Caddyfile is and how the `api.sitelenz.online` block is served; the commands assume Caddy runs under systemd with `/etc/caddy/Caddyfile`.
```bash
systemctl status caddy --no-pager | head -5
sudo grep -n "sitelenz" /etc/caddy/Caddyfile    # api block only, no staging block yet
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-staging
sudo tee -a /etc/caddy/Caddyfile < src/$SHA/staging/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile \
  && sudo systemctl reload caddy
# If validation fails: sudo cp /etc/caddy/Caddyfile.before-staging /etc/caddy/Caddyfile
```

## 9. Check from outside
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
Both hashes must equal the one in `agent-card/README.md`, and the headers must show no `content-encoding`. If they differ, a proxy setting (for example a global `encode`) is altering the response: stop, and do not register.

## Updating staging
Repeat steps 1 and 3 with the new commit, then 6 and 7. Afterwards remove the old `sitelenz-staging-keep-*` containers and old staging images by name. Never run `docker system prune` or `docker container prune` on this server.

## Removing staging
```bash
cd /opt/apps/sitelenz-staging && docker compose -p sitelenz-staging down
docker ps -a --format '{{.Names}}' | grep '^sitelenz-staging-keep-' | xargs -r docker rm
docker images --format '{{.Repository}}:{{.Tag}}' | grep '^sitelenz-staging-' | xargs -r docker rmi
sudo nano /etc/caddy/Caddyfile      # delete the staging block, then validate and reload
# Database and role, only if their data is no longer wanted:
#   DROP DATABASE sitelenz_staging;  DROP ROLE sitelenz_staging;
```
Staging's Redis keys all start with `sitelenz-staging:`.
