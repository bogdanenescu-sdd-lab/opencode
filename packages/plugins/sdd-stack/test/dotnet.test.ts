import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { newTask } from "../src/backlog.js"
import { gate as coverageGate, parseCobertura } from "../src/catalog/changed_line_coverage.js"
import { check as dotnetCheck } from "../src/catalog/dotnet_coherence.js"
import { gate as migrationsGate } from "../src/catalog/migration_order.js"
import { gate as pinnedGate } from "../src/catalog/pinned_dependencies.js"
import { loadConfig } from "../src/config.js"
import { classify } from "../src/layout.js"
import { make } from "../src/reporters.js"
import { applies, load as loadTopics, problems } from "../src/rules.js"
import { initProject } from "../src/scaffold.js"

// The .NET stack (ST-3) and what the engine adds for it: the `dotnet` gate, the `.trx` reporter, Cobertura coverage,
// NuGet pinning and EF Core migrations. A new stack has no gen-harness baseline: the samples below are its baseline,
// checked against what the .NET 10 SDK, NuGet and the test platform really write (the opt-in test at the end).

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function temp(prefix: string) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  made.push(folder)
  return folder
}

function write(root: string, files: Record<string, string>) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
}

function git(root: string, ...args: string[]) {
  return Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root }).stdout.toString().trim()
}

const TASK = newTask({ id: "SHP-01", title: "t", phase: 1, kind: "implement", goal: "g" })

let root = ""
let cfg: Record<string, unknown> = {}
beforeAll(async () => {
  root = temp("sdd-dotnet-")
  git(root, "init", "-q")
  await initProject(root, "dotnet", "Shop", "Acme.Shop", false, "example/model-1")
  cfg = await loadConfig(root)
})

describe("the stack in a project", () => {
  test("init writes its rules, the template with the namespace, and a valid configuration", () => {
    expect(readFileSync(path.join(root, "_reference", "stack", "ArchitectureTests.cs"), "utf8")).toContain('private const string Root = "Acme.Shop";')
    expect(problems(root, cfg)).toEqual([])
    const shape = cfg as unknown as { gates: { reporter: { type: string }; commands: { suite: string } }; backlog_rules: { required_gates: Record<string, string[]> } }
    expect(shape.gates.reporter.type).toBe("trx")
    expect(shape.gates.commands.suite).toStartWith("node ci/scripts/keycloak-import.mjs && ")
    for (const kind of ["implement", "integration", "scaffold"]) expect(shape.backlog_rules.required_gates[kind]).toContain("dotnet")
  })

  test("each topic loads for its tasks only", () => {
    const topics = loadTopics(root, cfg)
    const loaded = (task: { kind: string; paths: string[] }) => topics.filter((topic) => applies(topic, task)).map((topic) => topic.name).sort()
    expect(loaded({ kind: "implement", paths: ["app/src/Api/Features/Orders/**"] })).toEqual(["backend"])
    expect(loaded({ kind: "ui", paths: ["web/src/features/Orders/**"] })).toEqual(["ui"])
    expect(loaded({ kind: "implement", paths: ["app/src/Api/Migrations/**"] })).toEqual(["backend", "database"])
    expect(loaded({ kind: "scaffold", paths: ["app/**"] })).toEqual(["backend", "database", "scaffold", "stack"])
  })

  test("every file of the layout has its role, and a stray file has none", () => {
    const files: Record<string, string | undefined> = {
      "app/App.slnx": "solution",
      "app/Directory.Packages.props": "build",
      "app/.config/dotnet-tools.json": "build",
      "app/src/Api/Api.csproj": "project",
      "app/src/Api/packages.lock.json": "lock",
      "app/src/Api/Program.cs": "entry-point",
      "app/src/Api/appsettings.Development.json": "configuration",
      "app/src/Api/Features/Orders/Domain/Order.cs": "domain",
      "app/src/Api/Features/Orders/Application/PlaceOrder.cs": "application",
      "app/src/Api/Features/Orders/Infrastructure/OrderConfiguration.cs": "infrastructure",
      "app/src/Api/Features/Orders/Endpoints/OrderEndpoints.cs": "endpoints",
      "app/src/Api/Shared/AppDbContext.cs": "shared",
      "app/src/Api/Migrations/20261206120000_AddOrders.cs": "migration",
      "app/tests/Api.Tests/ArchitectureTests.cs": "architecture-test",
      "app/tests/Api.Tests/Features/Orders/PlaceOrderTests.cs": "test",
      "web/src/features/Orders/OrderList.tsx": "ui-feature",
      "web/package.json": "ui-configuration",
      "deploy/keycloak/realm.json": "realm",
      "app/src/Api/Orders.cs": undefined,
      "app/src/Other/Other.csproj": undefined,
    }
    expect(Object.fromEntries(Object.keys(files).map((file) => [file, classify(file, cfg)[0]]))).toEqual(files)
  })
})

// A solution as `dotnet new` and `dotnet restore` leave it (trimmed lock files).
const PROPS = `<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="Microsoft.AspNetCore.Authentication.JwtBearer" Version="10.0.15" />
    <PackageVersion Include="xunit.v3" Version="4.0.4" />
  </ItemGroup>
</Project>
`
const BUILD = `<Project>
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>
  </PropertyGroup>
</Project>
`
const API = `<Project Sdk="Microsoft.NET.Sdk.Web">
  <ItemGroup>
    <PackageReference Include="Microsoft.AspNetCore.Authentication.JwtBearer" />
  </ItemGroup>
</Project>
`
const TESTS = `<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <PackageReference Include="xunit.v3" />
    <ProjectReference Include="../../src/Api/Api.csproj" />
  </ItemGroup>
</Project>
`
const lock = (id: string, version: string, framework = "net10.0") =>
  JSON.stringify({ version: 2, dependencies: { [framework]: { [id]: { type: "Direct", requested: `[${version}, )`, resolved: version, contentHash: "x" } } } })

function solution(files: Record<string, string> = {}) {
  const at = temp("sdd-dotnet-sln-")
  write(at, {
    "app/Directory.Packages.props": PROPS,
    "app/Directory.Build.props": BUILD,
    "app/src/Api/Api.csproj": API,
    "app/src/Api/packages.lock.json": lock("Microsoft.AspNetCore.Authentication.JwtBearer", "10.0.15"),
    "app/tests/Api.Tests/Api.Tests.csproj": TESTS,
    "app/tests/Api.Tests/packages.lock.json": lock("xunit.v3", "4.0.4"),
    ...files,
  })
  return at
}

describe("the dotnet gate", () => {
  const settings = { root: "app", framework: "net10.0", forbidden: ["Testcontainers*"] }

  test("one coherent solution passes", () => {
    expect(dotnetCheck(solution(), settings)).toEqual([])
  })

  test("versions outside Directory.Packages.props are refused", () => {
    const own = API.replace('JwtBearer" />', 'JwtBearer" Version="10.0.14" />')
    expect(dotnetCheck(solution({ "app/src/Api/Api.csproj": own }), settings)).toEqual([
      "app/src/Api/Api.csproj: Microsoft.AspNetCore.Authentication.JwtBearer states its own version; versions live in Directory.Packages.props only",
    ])
    const off = PROPS.replace("<ManagePackageVersionsCentrally>true", "<ManagePackageVersionsCentrally>false")
    expect(dotnetCheck(solution({ "app/Directory.Packages.props": off }), settings)).toEqual(["app/Directory.Packages.props: ManagePackageVersionsCentrally must be true"])
    const at = solution()
    rmSync(path.join(at, "app", "Directory.Packages.props"))
    expect(dotnetCheck(at, settings)[0]).toContain("Directory.Packages.props: missing")
  })

  test("a second framework, or another one, is refused", () => {
    const several = TESTS.replace("<ItemGroup>", "<PropertyGroup><TargetFrameworks>net10.0;net9.0</TargetFrameworks></PropertyGroup><ItemGroup>")
    expect(dotnetCheck(solution({ "app/tests/Api.Tests/Api.Tests.csproj": several }), settings)).toContain(
      "app/tests/Api.Tests/Api.Tests.csproj: targets several frameworks (TargetFrameworks); the stack has one",
    )
    const other = API.replace("<ItemGroup>", "<PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup><ItemGroup>")
    expect(dotnetCheck(solution({ "app/src/Api/Api.csproj": other }), settings)).toContain("app/src/Api/Api.csproj: targets 'net9.0', the stack runs net10.0")
  })

  test("lock files must exist and agree with the versions and the framework", () => {
    const at = solution({ "app/src/Api/packages.lock.json": lock("Microsoft.AspNetCore.Authentication.JwtBearer", "10.0.14") })
    expect(dotnetCheck(at, settings)).toEqual([
      "app/src/Api/packages.lock.json: Microsoft.AspNetCore.Authentication.JwtBearer resolved to 10.0.14, Directory.Packages.props says 10.0.15 - restore again",
    ])
    expect(dotnetCheck(solution({ "app/tests/Api.Tests/packages.lock.json": lock("xunit.v3", "4.0.4", "net9.0") }), settings)).toEqual([
      "app/tests/Api.Tests/packages.lock.json: made for net9.0, the stack runs net10.0 - restore again",
    ])
    const missing = solution()
    rmSync(path.join(missing, "app", "src", "Api", "packages.lock.json"))
    expect(dotnetCheck(missing, settings)).toEqual(["app/src/Api/packages.lock.json: missing - restore writes it; commit it"])
    const unlocked = BUILD.replace("<RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>", "")
    expect(dotnetCheck(solution({ "app/Directory.Build.props": unlocked }), settings)).toHaveLength(2)
  })

  test("packages that are not part of the stack are refused", () => {
    const props = PROPS.replace("</ItemGroup>", '<PackageVersion Include="Testcontainers.PostgreSql" Version="4.9.0" /></ItemGroup>')
    expect(dotnetCheck(solution({ "app/Directory.Packages.props": props }), settings)).toEqual(["testcontainers.postgresql: not part of this stack"])
  })
})

describe("NuGet in the pinned gate", () => {
  test("exact versions pass; floating versions and ranges are refused, also through a property", () => {
    const at = temp("sdd-nuget-")
    write(at, {
      "Directory.Packages.props": `<Project><PropertyGroup><Ef>10.0.15</Ef><Floating>10.*</Floating></PropertyGroup><ItemGroup>
<PackageVersion Include="Microsoft.EntityFrameworkCore" Version="$(Ef)" />
<PackageVersion Include="A" Version="10.0.*" />
<PackageVersion Include="B" Version="[1.0,2.0)" />
<PackageVersion Include="C" Version="[1.2.3]" />
<PackageVersion Include="D" Version="$(Floating)" />
<!-- <PackageVersion Include="E" Version="*" /> -->
</ItemGroup></Project>`,
      "Api.csproj": '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><PackageReference Include="F" /><PackageReference Include="G"><Version>1.*</Version></PackageReference></ItemGroup></Project>',
    })
    const result = pinnedGate({ task: TASK, changed: ["Directory.Packages.props", "Api.csproj"], lockedChanged: [], root: at, cfg: {} })
    expect(result.detail.split("\n")).toEqual([
      "Directory.Packages.props:3: not pinned: A 10.0.*",
      "Directory.Packages.props:4: not pinned: B [1.0,2.0)",
      "Directory.Packages.props:6: not pinned: D $(Floating) (= 10.*)",
      "Api.csproj:1: not pinned: G 1.*",
    ])
  })
})

describe("the .trx reporter", () => {
  const TRX = (results: string, classes: string[]) => `<?xml version="1.0" encoding="utf-8"?>
<TestRun id="1" name="run" xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">
  <Results>${results}</Results>
  <TestDefinitions>${classes.map((name, index) => `<UnitTest id="${index}" name="t${index}"><TestMethod className="${name}" name="m${index}" /></UnitTest>`).join("")}</TestDefinitions>
  <ResultSummary outcome="Completed"><Counters total="0" /></ResultSummary>
</TestRun>`
  const report = (text: string) => {
    const at = temp("sdd-trx-")
    write(at, { "app/TestResults/results.trx": text })
    return at
  }
  const reporter = make({ type: "trx", glob: "app/TestResults/results.trx", suites: "classes" })

  test("each result is a test, counted by its outcome", () => {
    const outcomes = ["Passed", "Passed", "Failed", "Error", "Timeout", "NotExecuted"]
    const at = report(TRX(outcomes.map((outcome, index) => `<UnitTestResult testId="${index}" outcome="${outcome}" />`).join(""), []))
    expect(reporter.counts(at, "")).toEqual({ tests: 6, failures: 1, errors: 2, skipped: 1 })
  })

  test("every test class must be a test file, and an unreadable report is reported", () => {
    const at = report(TRX('<UnitTestResult testId="0" outcome="Passed" />', ["Acme.Shop.Tests.Features.Orders.PlaceOrderTests", "Acme.Shop.Tests.Planted"]))
    expect(reporter.problems(at, ["app/tests/Api.Tests/Features/Orders/PlaceOrderTests.cs"])).toEqual([
      "app/TestResults/results.trx: reports 'Acme.Shop.Tests.Planted', which is no test file of the project",
    ])
    writeFileSync(path.join(at, "app", "TestResults", "results.trx"), "<TestRun><Results>")
    expect(reporter.problems(at, [])).toEqual(["app/TestResults/results.trx: the report is not readable"])
  })
})

describe("Cobertura in the coverage gate", () => {
  test("changed lines are found under the report's absolute or relative file names", () => {
    const at = temp("sdd-cobertura-")
    git(at, "init", "-q")
    write(at, { "app/src/Api/Features/Orders/Domain/Order.cs": "namespace X;\npublic sealed record Order(string Id)\n{\n}\n" })
    git(at, "add", "-A")
    git(at, "commit", "-qm", "start")
    const start = git(at, "rev-parse", "HEAD")
    write(at, {
      "app/src/Api/Features/Orders/Domain/Order.cs": "namespace X;\npublic sealed record Order(string Id)\n{\n    public bool Big => Id.Length > 3;\n    public bool Small => Id.Length < 2;\n}\n",
      "app/TestResults/coverage.cobertura.xml": `<?xml version="1.0"?><coverage><packages><package name="Api"><classes>
<class name="Order" filename="${at}/app/src/Api/Features/Orders/Domain/Order.cs"><lines><line number="4" hits="1" /><line number="5" hits="0" /></lines></class>
<class name="Order/Inner" filename="src\\Api\\Features\\Orders\\Domain\\Order.cs"><lines><line number="5" hits="0" /></lines></class>
</classes></package></packages></coverage>`,
    })
    const read = parseCobertura(path.join(at, "app", "TestResults", "coverage.cobertura.xml"))
    expect(read.get("src/Api/Features/Orders/Domain/Order.cs")).toEqual(new Map([[5, 0]]))
    const result = coverageGate({
      task: TASK,
      changed: ["app/src/Api/Features/Orders/Domain/Order.cs"],
      lockedChanged: [],
      root: at,
      checkpoint: start,
      cfg: { catalog: { coverage: { cobertura: "app/TestResults/coverage.cobertura.xml", min: 80 } }, gates: {} },
    })
    expect([result.ok, result.summary, result.detail]).toEqual([false, "changed-line coverage 50% (need 80%)", "app/src/Api/Features/Orders/Domain/Order.cs:5"])
  })
})

describe("EF Core migrations", () => {
  const settings = {
    catalog: {
      migrations: {
        dir: "app/src/Api/Migrations",
        pattern: "^(\\d{14})_[A-Z][A-Za-z0-9]*\\.cs$",
        ignore: ["*.Designer.cs", "*ModelSnapshot.cs"],
        mutable: ["*ModelSnapshot.cs"],
      },
    },
  }
  const DIR = "app/src/Api/Migrations"
  const migration = (stamp: string, name: string) => ({ [`${DIR}/${stamp}_${name}.cs`]: `// ${name}\n`, [`${DIR}/${stamp}_${name}.Designer.cs`]: `// ${name} designer\n` })

  function project() {
    const at = temp("sdd-ef-")
    git(at, "init", "-q")
    write(at, { ...migration("20261201120000", "Initial"), [`${DIR}/AppDbContextModelSnapshot.cs`]: "// v1\n" })
    git(at, "add", "-A")
    git(at, "commit", "-qm", "start")
    return { at, start: git(at, "rev-parse", "HEAD") }
  }
  const run = (at: string, start: string, changed: string[]) => migrationsGate({ task: TASK, changed, lockedChanged: [], root: at, checkpoint: start, cfg: settings })

  test("a new migration with its designer file and the changed snapshot passes", () => {
    const { at, start } = project()
    write(at, { ...migration("20261206120000", "AddOrders"), [`${DIR}/AppDbContextModelSnapshot.cs`]: "// v2\n" })
    const changed = [`${DIR}/20261206120000_AddOrders.cs`, `${DIR}/20261206120000_AddOrders.Designer.cs`, `${DIR}/AppDbContextModelSnapshot.cs`]
    expect([run(at, start, changed).ok, run(at, start, changed).detail]).toEqual([true, ""])
  })

  test("an edited migration or designer file is refused; an older new migration and a stray name too", () => {
    const { at, start } = project()
    write(at, { [`${DIR}/20261201120000_Initial.Designer.cs`]: "// edited\n" })
    expect(run(at, start, [`${DIR}/20261201120000_Initial.Designer.cs`]).detail).toBe(
      `${DIR}/20261201120000_Initial.Designer.cs: an existing migration was changed or removed (add a new migration instead)`,
    )
    const older = project()
    write(older.at, { ...migration("20261101120000", "Late"), [`${DIR}/notes.txt`]: "x\n" })
    expect(run(older.at, older.start, [`${DIR}/20261101120000_Late.cs`, `${DIR}/notes.txt`]).detail.split("\n")).toEqual([
      `${DIR}/notes.txt: does not match ^(\\d{14})_[A-Z][A-Za-z0-9]*\\.cs$`,
      "new migration version 20261101120000 is not newer than existing version 20261201120000",
    ])
  })
})

// The solution the scaffold task builds, for real: it needs the .NET 10 SDK and NuGet, which CI does not have, so it
// runs only with SDD_DOTNET_TESTS=1 (it was run that way when the stack was added).
describe.skipIf(!process.env.SDD_DOTNET_TESTS)("with the .NET SDK", () => {
  const SOURCES: Record<string, string> = {
    "global.json": '{\n  "sdk": { "version": "10.0.100", "rollForward": "latestFeature" },\n  "test": { "runner": "Microsoft.Testing.Platform" }\n}\n',
    "app/Directory.Build.props":
      "<Project>\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>\n    <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>\n    <RootNamespace>Acme.Shop</RootNamespace>\n  </PropertyGroup>\n</Project>\n",
    "app/Directory.Packages.props":
      '<Project>\n  <PropertyGroup>\n    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageVersion Include="xunit.v3" Version="4.0.4" />\n    <PackageVersion Include="Microsoft.Testing.Extensions.TrxReport" Version="2.5.3" />\n    <PackageVersion Include="Microsoft.Testing.Extensions.CodeCoverage" Version="18.12.0" />\n    <PackageVersion Include="NetArchTest.Rules" Version="1.3.2" />\n  </ItemGroup>\n</Project>\n',
    "app/App.slnx": '<Solution>\n  <Project Path="src/Api/Api.csproj" />\n  <Project Path="tests/Api.Tests/Api.Tests.csproj" />\n</Solution>\n',
    "app/src/Api/Api.csproj": '<Project Sdk="Microsoft.NET.Sdk.Web">\n</Project>\n',
    "app/src/Api/Program.cs": 'var app = WebApplication.CreateBuilder(args).Build();\napp.MapGet("/health", () => "ok");\napp.Run();\n\npublic partial class Program;\n',
    "app/src/Api/Shared/Money.cs": "namespace Acme.Shop.Shared;\n\npublic sealed record Money(long Cents);\n",
    "app/src/Api/Features/Orders/Domain/Order.cs": "using Acme.Shop.Shared;\n\nnamespace Acme.Shop.Features.Orders.Domain;\n\npublic sealed record Order(string Id, Money Total);\n",
    "app/src/Api/Features/Orders/Application/PlaceOrder.cs":
      "using Acme.Shop.Features.Orders.Domain;\n\nnamespace Acme.Shop.Features.Orders.Application;\n\npublic interface IOrders\n{\n    void Save(Order order);\n}\n\npublic sealed class PlaceOrder(IOrders orders)\n{\n    public void Handle(Order order) => orders.Save(order);\n}\n",
    "app/src/Api/Features/Orders/Infrastructure/MemoryOrders.cs":
      "using Acme.Shop.Features.Orders.Application;\nusing Acme.Shop.Features.Orders.Domain;\n\nnamespace Acme.Shop.Features.Orders.Infrastructure;\n\npublic sealed class MemoryOrders : IOrders\n{\n    public List<Order> Saved { get; } = [];\n\n    public void Save(Order order) => Saved.Add(order);\n}\n",
    "app/tests/Api.Tests/Api.Tests.csproj":
      '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <IsPackable>false</IsPackable>\n    <RootNamespace>Acme.Shop.Tests</RootNamespace>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="xunit.v3" />\n    <PackageReference Include="Microsoft.Testing.Extensions.TrxReport" />\n    <PackageReference Include="Microsoft.Testing.Extensions.CodeCoverage" />\n    <PackageReference Include="NetArchTest.Rules" />\n  </ItemGroup>\n  <ItemGroup>\n    <ProjectReference Include="../../src/Api/Api.csproj" />\n  </ItemGroup>\n</Project>\n',
    "app/tests/Api.Tests/Features/Orders/OrderTests.cs":
      "using Acme.Shop.Features.Orders.Application;\nusing Acme.Shop.Features.Orders.Domain;\nusing Acme.Shop.Features.Orders.Infrastructure;\nusing Acme.Shop.Shared;\nusing Xunit;\n\nnamespace Acme.Shop.Tests.Features.Orders;\n\npublic class OrderTests\n{\n    [Fact]\n    public void GivenAnOrder_WhenPlaced_ThenItIsSaved()\n    {\n        var orders = new MemoryOrders();\n        new PlaceOrder(orders).Handle(new Order(\"o1\", new Money(5)));\n        Assert.Single(orders.Saved);\n    }\n}\n",
  }

  test("the solution restores, its tests and architecture rules pass, and the gates read what it wrote", async () => {
    const at = temp("sdd-dotnet-sdk-")
    git(at, "init", "-q")
    await initProject(at, "dotnet", "Shop", "Acme.Shop", false, "example/model-1")
    const project = await loadConfig(at)
    write(at, SOURCES)
    cpSync(path.join(at, "_reference", "stack", "ArchitectureTests.cs"), path.join(at, "app", "tests", "Api.Tests", "ArchitectureTests.cs"))
    const sh = (command: string) => Bun.spawnSync(["sh", "-c", command], { cwd: at })
    // "" when the command succeeds, else what it printed
    const ok = (command: string) => {
      const done = sh(command)
      return done.exitCode === 0 ? "" : `${done.stdout.toString()}${done.stderr.toString()}`.slice(-3000)
    }
    expect(ok("dotnet restore app/App.slnx")).toBe("")
    expect(dotnetCheck(at, (project.catalog as Record<string, Record<string, unknown>>).dotnet ?? {})).toEqual([])
    const commands = (project as unknown as { gates: { commands: { arch: string; tests: string } } }).gates.commands
    const reporter = make((project.gates as Record<string, unknown>).reporter)
    const testFiles = ["app/tests/Api.Tests/ArchitectureTests.cs", "app/tests/Api.Tests/Features/Orders/OrderTests.cs"]
    expect(ok(commands.arch)).toBe("")
    expect([reporter.counts(at, ""), reporter.problems(at, testFiles)]).toEqual([{ tests: 8, failures: 0, errors: 0, skipped: 0 }, []])
    expect(ok(commands.tests.replace("{tests}", "Acme.Shop.Tests.Features.Orders.*"))).toBe("")
    expect(reporter.counts(at, "")).toEqual({ tests: 1, failures: 0, errors: 0, skipped: 0 })
    const coverage = "dotnet test --solution app/App.slnx --results-directory app/TestResults --coverage --coverage-output-format cobertura --coverage-output coverage.cobertura.xml"
    expect(ok(coverage)).toBe("")
    const covered = parseCobertura(path.join(at, "app", "TestResults", "coverage.cobertura.xml"))
    expect([...covered.keys()].some((file) => file.endsWith("/app/src/Api/Features/Orders/Application/PlaceOrder.cs"))).toBe(true)
    write(at, { "app/src/Api/Features/Orders/Domain/Leak.cs": "using Acme.Shop.Features.Orders.Application;\n\nnamespace Acme.Shop.Features.Orders.Domain;\n\npublic sealed class Leak(IOrders orders)\n{\n    public IOrders Orders { get; } = orders;\n}\n" })
    expect(sh(commands.arch).exitCode).not.toBe(0)
    expect(reporter.counts(at, "")).toEqual({ tests: 8, failures: 1, errors: 0, skipped: 0 })
  }, 600_000)
})
