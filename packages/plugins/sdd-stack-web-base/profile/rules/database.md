---
paths: ["**/*.sql"]
on_request: true
---
The database is PostgreSQL. The stack's rules name its migration tool and folder.
1. Schema changes are migrations, numbered higher than every existing one. A migration that exists is never edited
   or removed; fix forward with a new one.
2. Every table has a primary key; foreign keys and the columns used in `WHERE` and `JOIN` are indexed.
3. Columns are `NOT NULL` unless absence has a meaning; money is `NUMERIC(19,4)`; time is `TIMESTAMPTZ`.
4. A migration must work on a database with data: add nullable or defaulted columns, backfill, then tighten.
5. No data of real persons in migrations or seed scripts.
6. Tests run against a real PostgreSQL, reached through `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD`.
   A test never starts a database itself (no Testcontainers, no Dev Services) and leaves no data behind for the next
   one: it runs in a transaction that is rolled back, or cleans up what it wrote.
