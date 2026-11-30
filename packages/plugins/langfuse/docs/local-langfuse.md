# Run Langfuse locally

Self-hosted Langfuse v4 needs ClickHouse, Redis, S3-compatible storage (MinIO), Postgres, a web container and a worker. Langfuse's Docker Compose setup runs all of them on one machine. Their guide recommends at least 4 cores, 16 GiB of memory and 100 GiB of disk, and says Compose is for local use and testing only, with no high availability or backups. The spike ran on 8 cores and 16 GiB.

## Start it

```sh
mkdir langfuse-local && cd langfuse-local
curl -fsSL -o docker-compose.yml https://raw.githubusercontent.com/langfuse/langfuse/main/docker-compose.yml
```

Create `.env` next to it. The `LANGFUSE_INIT_*` values make Langfuse create an organization, a project, API keys and a user on first start, so no sign-up is needed. Use your own values:

```sh
LANGFUSE_INIT_ORG_ID=local
LANGFUSE_INIT_ORG_NAME=Local
LANGFUSE_INIT_PROJECT_ID=opencode
LANGFUSE_INIT_PROJECT_NAME=OpenCode
LANGFUSE_INIT_PROJECT_PUBLIC_KEY=pk-lf-<choose>
LANGFUSE_INIT_PROJECT_SECRET_KEY=sk-lf-<choose>
LANGFUSE_INIT_USER_EMAIL=you@example.com
LANGFUSE_INIT_USER_NAME=You
LANGFUSE_INIT_USER_PASSWORD=<choose>
```

```sh
docker compose up -d
curl http://localhost:3000/api/public/health   # {"status":"OK","version":"4.x.x"}
```

The first start pulls several images and runs database migrations, so the web container takes about a minute to answer. Sign in at <http://localhost:3000> with the user above.

For anything beyond a throwaway setup, replace the values marked `# CHANGEME` in the Compose file (database, Redis, MinIO and ClickHouse passwords, `SALT`, `ENCRYPTION_KEY`, `NEXTAUTH_SECRET`).

### Port already in use

The Compose file publishes Postgres on `127.0.0.1:5432`. If a local Postgres already uses that port, change the mapping in your copy, for example to `127.0.0.1:55432:5432`. Nothing else needs to change, because the containers talk to each other over the Compose network.

## Check that OpenCode data would arrive

From this folder, with the keys from `.env`:

```sh
LANGFUSE_PUBLIC_KEY=pk-lf-<choose> LANGFUSE_SECRET_KEY=sk-lf-<choose> bun docs/spike/send-test-trace.ts
```

It sends one trace shaped like an OpenCode turn (an agent span, two model calls, one failing, and a tool call), reads it back through the v2 API, and prints `PASS` or `FAIL` for each mapping it relies on. Open the printed trace URL after signing in to see it.

## Stop it

```sh
docker compose down        # keep the data
docker compose down -v     # delete the data too
```
