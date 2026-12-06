---
kinds: [scaffold]
paths: ["app/Directory.Packages.props", "app/Directory.Build.props", "global.json", "app/src/Api/Api.csproj", "app/tests/Api.Tests/Api.Tests.csproj"]
on_request: true
---
The stack is one set of versions. The `dotnet` and `pinned` gates check every point below.
1. Central package management: `app/Directory.Packages.props` sets `ManagePackageVersionsCentrally` and holds every
   version as `<PackageVersion Include="..." Version="x.y.z" />`, exact (no `*`, no range). A project's
   `<PackageReference>` names the package only, never a `Version` or `VersionOverride`.
2. One target framework: `<TargetFramework>net10.0</TargetFramework>` in `Directory.Build.props`; no project sets its
   own or several (`TargetFrameworks`).
3. Lock files: `RestorePackagesWithLockFile` is true in `Directory.Build.props`; every project's `packages.lock.json`
   is committed and agrees with `Directory.Packages.props` (restore again after a version change). CI restores with
   `--locked-mode`.
4. A set that was current on 2026-12-06 (.NET 10 LTS): SDK 10.0.401, ASP.NET Core and EF Core 10.0.15,
   Npgsql.EntityFrameworkCore.PostgreSQL 10.0.4, xunit.v3 4.0.4, Microsoft.Testing.Extensions.TrxReport 2.5.3,
   Microsoft.Testing.Extensions.CodeCoverage 18.12.0, NetArchTest.Rules 1.3.2; tools dotnet-ef 10.0.15 and CycloneDX
   6.3.2. Move ASP.NET Core, EF Core and the EF provider together.
5. Not part of this stack, never referenced: Testcontainers (tests use the services of the environment), Keycloak
   client libraries next to JWT bearer authentication, a second ORM (Dapper next to EF Core), a second JSON
   library (Newtonsoft.Json next to System.Text.Json), FluentAssertions (its licence is commercial since version 8).
