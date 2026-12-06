---
kinds: [implement, integration, test-first]
paths: ["app/src/main/java/**", "app/src/test/java/**"]
---
1. `domain`: records and plain classes, no Spring, Jakarta or Hibernate annotations. Invariants are enforced in
   constructors and factory methods; illegal states cannot be built.
2. `application`: one class per use case with one public method. It defines the ports (interfaces) it needs; it is
   the transaction boundary (`@Transactional` here, never in controllers or repositories).
3. `infrastructure`: implements the ports (JPA entities, Spring Data repositories, REST clients). Entities are mapped
   to domain types here and never leave this package.
4. `api`: `@RestController` classes only translate: request record in (Bean Validation on every field, `@Valid`),
   use case call, response record out. No business logic. Every endpoint states who may call it (`@PreAuthorize`, or
   permitted on purpose in the security configuration).
5. Errors: domain errors are typed exceptions mapped to RFC 9457 problem details (`ProblemDetail`) in one
   `@RestControllerAdvice`; never return stack traces or internal messages.
6. Money is `BigDecimal` with an explicit scale and currency; time is `Instant`/`LocalDate` from an injected `Clock`.
7. Queries use parameters (derived queries, `@Query` with named parameters); never string concatenation.
8. Constructor injection only; no field injection, no `@Autowired` on fields.
9. Log with structured fields; never log tokens, passwords, or personal data.
10. Tests: domain and application tests are plain JUnit 5 + AssertJ with in-memory fakes of ports; Spring test
    slices (`@WebMvcTest`, `@DataJpaTest`) or `@SpringBootTest` only for `api` and `infrastructure`. Test names:
    `givenX_whenY_thenZ`.
