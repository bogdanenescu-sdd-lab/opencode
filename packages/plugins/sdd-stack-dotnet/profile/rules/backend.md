---
kinds: [implement, integration, test-first]
paths: ["app/src/**", "app/tests/**"]
---
1. `Domain`: records and plain classes, no ASP.NET Core, EF Core or `Microsoft.Extensions` types. Invariants are
   enforced in constructors and factory methods; illegal states cannot be built. Nullable reference types are on.
2. `Application`: one class per use case with one public method. It defines the ports (interfaces) it needs and owns
   the unit of work (`SaveChangesAsync` happens once, at the end of the use case, through a port).
3. `Infrastructure`: implements the ports (EF Core entity configuration, repositories, typed HTTP clients). Entities are
   mapped to domain types here and never leave this folder.
4. `Endpoints`: minimal API endpoints in a static `Map<Slice>Endpoints` extension only translate: request record in
   (validated), use case call, response record out. No business logic. Every endpoint states who may call it
   (`RequireAuthorization` with a policy, or `AllowAnonymous` on purpose).
5. Errors: domain errors are typed exceptions or results mapped to RFC 9457 problem details in one place
   (`AddProblemDetails` and one exception handler); never return stack traces or internal messages.
6. Money is `decimal` with an explicit currency; time is `DateTimeOffset`/`DateOnly` from an injected `TimeProvider`.
7. Queries use LINQ or parameters (`FromSql` with interpolated parameters); never string concatenation.
8. Constructor injection only; services are registered once per slice in an `Add<Slice>` extension called by
   `Program.cs`. `async` all the way, with `CancellationToken` passed through.
9. Log with structured message templates; never log tokens, passwords, or personal data.
10. Tests: xUnit v3. Domain and application tests use in-memory fakes of ports; `WebApplicationFactory<Program>` only
    for `Endpoints` and `Infrastructure`. Test names: `GivenX_WhenY_ThenZ`.
