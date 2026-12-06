---
kinds: [implement, integration, test-first]
paths: ["api/src/**"]
---
1. `domain`: classes and types of the business; no NestJS, no `pg`, no decorators. Invariants are enforced in
   constructors and factory functions; illegal states cannot be built. `strict` TypeScript, no `any`.
2. `application`: one class per use case with one public method, `@Injectable()` (the only NestJS import allowed
   here). It defines the ports it needs as interfaces with a symbol token (`export const ORDERS = Symbol("Orders")`)
   and receives them with `@Inject(TOKEN)`. It owns the transaction: one `UnitOfWork` port, used once per use case.
3. `infrastructure`: implements the ports: SQL through the shared `pg` pool, typed HTTP clients. Rows are mapped to
   domain types here and never leave this folder. The slice's module binds each port to its implementation
   (`{ provide: ORDERS, useClass: PgOrders }`).
4. `api`: controllers only translate: request DTO in (validated at the boundary with one schema per request), use case
   call, response out. No business logic. Every route states who may call it (`@Roles(...)` with the shared guard, or
   `@Public()` on purpose); everything else is denied.
5. Errors: domain errors are typed classes mapped to RFC 9457 problem details by one exception filter in `shared`;
   never return stack traces or internal messages.
6. Money is integer minor units (or a decimal type from `shared`), never `number` with fractions; time is an ISO
   instant from an injected clock.
7. SQL is written by hand with parameters (`$1`, `$2`); never string concatenation, never an ORM or query builder.
8. Log with structured fields (NestJS `Logger`); never log tokens, passwords, or personal data.
9. Tests: Vitest next to the code (`*.test.ts`). Domain and application tests use in-memory fakes of ports;
   `@nestjs/testing` with supertest only for `api` and `infrastructure`. Test names say given/when/then.
