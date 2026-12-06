---
paths: ["api/migrations/**"]
---
1. Schema changes are node-pg-migrate SQL migrations made by `npm run -w api migrate create <name>`:
   `api/migrations/<yyyyMMddHHmmssSSS>_<name>.sql` with an `-- Up Migration` and a `-- Down Migration` part. A new
   one is newer than every existing one. A migration that exists is never edited or removed; fix forward with a new
   one.
2. Every table has a primary key; foreign keys and the columns used in `WHERE` and `JOIN` are indexed.
3. Columns are `NOT NULL` unless absence has a meaning; money is `NUMERIC(19,4)`; time is `TIMESTAMPTZ`.
4. A migration must work on a database with data: add nullable or defaulted columns, backfill, then tighten.
5. No data of real persons in migrations or seed scripts.
6. Tests run against the PostgreSQL of the environment: `pg` reads `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and
   `PGPASSWORD` itself; no Testcontainers. A test leaves no data behind for the next one: it runs in a transaction
   that is rolled back, or removes what it wrote.
