---
paths: ["app/src/main/resources/db/migration/**"]
---
1. Schema changes are Flyway migrations named `V<number>__<lower_snake_case>.sql`, with a number higher than every
   existing one. A migration that exists is never edited or removed; fix forward with a new one. Hibernate never
   changes the schema (`spring.jpa.hibernate.ddl-auto=validate`).
2. Every table has a primary key; foreign keys and the columns used in `WHERE` and `JOIN` are indexed.
3. Columns are `NOT NULL` unless absence has a meaning; money is `NUMERIC(19,4)`; time is `TIMESTAMPTZ`.
4. A migration must work on a database with data: add nullable or defaulted columns, backfill, then tighten.
5. No data of real persons in migrations or seed scripts.
6. Tests run against the PostgreSQL of the environment: `spring.datasource.url` is
   `jdbc:postgresql://${PGHOST:localhost}:${PGPORT:5432}/${PGDATABASE}`, with `${PGUSER}` and `${PGPASSWORD}`; no
   Testcontainers, no Docker Compose support. `@DataJpaTest` keeps that database
   (`@AutoConfigureTestDatabase(replace = NONE)`). A test leaves no data behind for the next one: it runs in a
   transaction that is rolled back, or removes what it wrote.
