---
paths: ["app/src/Api/Migrations/**"]
---
1. Schema changes are EF Core migrations made by `dotnet ef migrations add <Name>` (the tool in
   `.config/dotnet-tools.json`): `<yyyyMMddHHmmss>_<Name>.cs`, its `.Designer.cs`, and the model snapshot, in
   `app/src/Api/Migrations`. A new one is newer than every existing one. A migration that exists is never edited or
   removed (only the snapshot changes); fix forward with a new one. The application never calls `EnsureCreated`.
2. Every table has a primary key; foreign keys and the columns used in `WHERE` and `JOIN` are indexed.
3. Columns are required unless absence has a meaning; money is `numeric(19,4)`; time is `timestamptz`.
4. A migration must work on a database with data: add nullable or defaulted columns, backfill, then tighten.
5. No data of real persons in migrations or seed data.
6. Tests run against the PostgreSQL of the environment: Npgsql takes `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and
   `PGPASSWORD` from the environment; no Testcontainers. A test leaves no data behind for the next one: it runs in a
   transaction that is rolled back, or removes what it wrote.
