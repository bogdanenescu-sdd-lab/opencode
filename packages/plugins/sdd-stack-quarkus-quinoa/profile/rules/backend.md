---
kinds: [implement, integration, test-first]
paths: ["app/src/main/java/**", "app/src/test/java/**"]
---
1. `domain`: records and plain classes, no annotations of Jakarta, Quarkus or Hibernate. Invariants are enforced in
   constructors and factory methods; illegal states cannot be built.
2. `application`: one class per use case with one public method. It defines the ports (interfaces) it needs; it is
   the transaction boundary (`@Transactional` here, not in resources or repositories).
3. `infrastructure`: implements the ports (Panache repositories, REST clients). Entities are mapped to domain types
   here and never leave this package.
4. `api`: REST resources only translate: request DTO in (Bean Validation on every field), use case call, response
   DTO out. No business logic. Every endpoint declares its roles (`@RolesAllowed` or `@PermitAll` on purpose).
5. Errors: domain errors are typed exceptions mapped to RFC 7807 problem responses in one `ExceptionMapper`; never
   return stack traces or internal messages.
6. Money is `BigDecimal` with an explicit scale and currency; time is `Instant`/`LocalDate` from an injected `Clock`.
7. Queries use parameters (Panache `find("field = ?1", value)` or named parameters); never string concatenation.
8. Log with structured fields; never log tokens, passwords, or personal data.
9. Tests: domain and application tests are plain JUnit 5 + AssertJ with in-memory fakes of ports; `@QuarkusTest`
   only for `api` and `infrastructure`. Test names: `givenX_whenY_thenZ`.
