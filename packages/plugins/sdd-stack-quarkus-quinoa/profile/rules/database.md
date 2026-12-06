---
paths: ["app/src/main/resources/db/migration/**"]
---
1. Schema changes are Flyway migrations named `V<number>__<lower_snake_case>.sql`, with a number higher than every
   existing one. A migration that exists is never edited or removed; fix forward with a new one.
2. Every table has a primary key; foreign keys and the columns used in `WHERE` and `JOIN` are indexed.
3. Columns are `NOT NULL` unless absence has a meaning; money is `NUMERIC(19,4)`; time is `TIMESTAMPTZ`.
4. A migration must work on a database with data: add nullable or defaulted columns, backfill, then tighten.
5. No data of real persons in migrations or seed scripts.
6. Tests run against the PostgreSQL of the environment: `quarkus.datasource.jdbc.url` is
   `jdbc:postgresql://${PGHOST:localhost}:${PGPORT:5432}/${PGDATABASE}`, with `${PGUSER}` and `${PGPASSWORD}`; Dev
   Services are off (`quarkus.devservices.enabled=false`), so a test never starts a database. A test leaves no data
   behind for the next one: `@TestTransaction`, or it removes what it wrote.
