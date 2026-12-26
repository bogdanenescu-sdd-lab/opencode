import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { load, validate } from "../src/backlog.js"
import { checkManifest, checkTree } from "../src/catalog/stack_coherence.js"
import { loadConfig } from "../src/config.js"
import { classify } from "../src/layout.js"
import { applies, load as loadTopics, problems } from "../src/rules.js"
import { initProject } from "../src/scaffold.js"

// The Spring Boot stack (ST-2): a new stack on top of the web base. Its `stack` gate is the engine's, configured for
// Spring Boot; the manifests and trees below are its samples (there is no gen-harness baseline for a new stack).

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function temp(prefix: string) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  made.push(folder)
  return folder
}

let root = ""
let cfg: Record<string, unknown> = {}
beforeAll(async () => {
  root = temp("sdd-spring-")
  Bun.spawnSync(["git", "init", "-q"], { cwd: root })
  await initProject(root, "spring", "Shop", "com.acme.shop", false, "example/model-1")
  cfg = await loadConfig(root)
})

describe("the stack in a project", () => {
  test("init writes its rules, the base's import script and a project that validates", () => {
    for (const rel of ["_reference/rules.md", "_reference/rules/backend.md", "_reference/rules/stack.md", "_reference/stack/ArchitectureTest.java", "_reference/stack/dependency-cruiser.cjs", "ci/scripts/keycloak-import.mjs"])
      expect([rel, Bun.file(path.join(root, rel)).size > 0]).toEqual([rel, true])
    expect(readFileSync(path.join(root, "_reference", "stack", "ArchitectureTest.java"), "utf8")).toStartWith("package com.acme.shop;")
    expect(problems(root, cfg)).toEqual([])
    const shape = cfg as unknown as { gates: { commands: { suite: string; full: string }; requires: Record<string, string[]> }; backlog_rules: { required_gates: Record<string, string[]>; always_locked: string[] } }
    for (const command of [shape.gates.commands.suite, shape.gates.commands.full]) expect(command).toStartWith("node ci/scripts/keycloak-import.mjs && ")
    expect(shape.gates.requires.suite).toEqual(["database", "identity provider"])
    for (const kind of ["implement", "integration", "scaffold"]) expect(shape.backlog_rules.required_gates[kind]).toContain("stack")
    expect(shape.backlog_rules.always_locked).toEqual(["ci/scripts/keycloak-import.mjs", "app/src/test/java/**/ArchitectureTest.java", "web/.dependency-cruiser.cjs"])
  })

  test("each topic loads for its tasks only; the UI, database and identity rules are Spring's", () => {
    const topics = loadTopics(root, cfg)
    const loaded = (task: { kind: string; paths: string[]; topics?: string[] }) => topics.filter((topic) => applies(topic, task)).map((topic) => topic.name).sort()
    expect(loaded({ kind: "implement", paths: ["app/src/main/java/com/acme/shop/orders/**"] })).toEqual(["backend"])
    expect(loaded({ kind: "ui", paths: ["web/src/features/orders/**"] })).toEqual(["ui"])
    expect(loaded({ kind: "implement", paths: ["app/src/main/resources/db/migration/**"] })).toEqual(["backend", "database"])
    expect(loaded({ kind: "implement", paths: ["deploy/keycloak/**"] })).toEqual(["backend", "identity"])
    const text = (name: string) => topics.find((topic) => topic.name === name)?.text ?? ""
    expect(text("identity")).toContain("spring-boot-starter-oauth2-resource-server")
    expect(text("database")).toContain("spring.datasource.url")
  })

  test("every file of the layout has its role, and a stray file has none", () => {
    const base = "app/src/main/java/com/acme/shop"
    const files: Record<string, string | undefined> = {
      [`${base}/Application.java`]: "entry-point",
      [`${base}/orders/domain/Order.java`]: "domain",
      [`${base}/orders/application/PlaceOrder.java`]: "application",
      [`${base}/orders/infrastructure/OrderEntity.java`]: "infrastructure",
      [`${base}/orders/api/OrderController.java`]: "api",
      [`${base}/shared/SecurityConfig.java`]: "shared",
      "app/src/main/resources/db/migration/V1__orders.sql": "migration",
      "app/src/main/resources/application.properties": "configuration",
      "app/src/test/java/com/acme/shop/ArchitectureTest.java": "architecture-test",
      "app/src/test/java/com/acme/shop/orders/PlaceOrderTest.java": "test",
      "app/pom.xml": "build",
      "app/mvnw": "build-wrapper",
      "web/src/features/orders/OrderList.tsx": "ui-feature",
      "web/src/shared/http.ts": "ui-shared",
      "web/src/main.tsx": "ui-entry",
      "web/e2e/orders/list.spec.ts": "ui-e2e",
      "web/.dependency-cruiser.cjs": "ui-boundaries",
      "web/package.json": "ui-configuration",
      "web/.eslintrc.json": "ui-configuration",
      ".gitlab-ci.yml": "pipeline",
      "ci/scripts/keycloak-import.mjs": "pipeline-script",
      "deploy/keycloak/realm.json": "realm",
      "deploy/compose.yaml": "deployment",
      [`${base}/orders/Stray.java`]: undefined,
      "web/stray/x.ts": undefined,
    }
    expect(Object.fromEntries(Object.keys(files).map((file) => [file, classify(file, cfg)[0]]))).toEqual(files)
  })

  test("slices hold their back end and UI, and the migrations and realm are shared", async () => {
    const backlog = {
      tasks: [
        {
          id: "SHP-02", title: "place order", phase: 1, kind: "implement", goal: "g", acceptance: ["a"],
          slice: "orders", tests: "com/acme/shop/orders/**/*Test", spec: ["02_specs/output/orders.md#place"],
          paths: ["app/src/main/java/com/acme/shop/orders/**", "app/src/test/java/com/acme/shop/orders/**",
            "app/src/main/resources/db/migration/**", "deploy/keycloak/**"],
        },
        {
          id: "SHP-03", title: "other slice", phase: 1, kind: "implement", goal: "g", acceptance: ["a"],
          slice: "orders", tests: "x", spec: ["02_specs/output/orders.md#place"], paths: ["web/src/features/billing/**"],
        },
      ],
    }
    writeFileSync(path.join(root, "03_backlog", "backlog.yaml"), JSON.stringify(backlog))
    writeFileSync(
      path.join(root, "02_specs", "output", "orders.md"),
      "Status: approved\n\n# Orders\n\n## Place {#place}\n**Covers:** req-x\n**Behaviour:** Given x, when y, then z.\n**Acceptance:**\n- z holds\n",
    )
    const found = await validate(root, await load(root, cfg), cfg)
    expect(found.filter((problem) => problem.startsWith("SHP-02"))).toEqual([])
    expect(found.some((problem) => problem.includes("SHP-03") && problem.includes("outside slice 'orders'"))).toBe(true)
  })
})

describe("one Spring Boot: the stack gate's samples", () => {
  const POM = (body: { boms?: string; deps?: string; plugin?: string; parent?: string; properties?: string }) => `<?xml version="1.0"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  ${body.parent ?? ""}
  <groupId>com.acme</groupId><artifactId>shop</artifactId><version>1.0.0</version>
  <properties><spring-boot.version>4.2.0</spring-boot.version>${body.properties ?? ""}</properties>
  <dependencyManagement><dependencies>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-dependencies</artifactId>
      <version>\${spring-boot.version}</version><type>pom</type><scope>import</scope></dependency>
    ${body.boms ?? ""}
  </dependencies></dependencyManagement>
  <dependencies>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-oauth2-resource-server</artifactId></dependency>
    <dependency><groupId>org.flywaydb</groupId><artifactId>flyway-database-postgresql</artifactId></dependency>
    <dependency><groupId>com.tngtech.archunit</groupId><artifactId>archunit-junit5</artifactId><version>1.3.0</version><scope>test</scope></dependency>
    ${body.deps ?? ""}
  </dependencies>
  <build><plugins><plugin><groupId>org.springframework.boot</groupId><artifactId>spring-boot-maven-plugin</artifactId>
    <version>${body.plugin ?? "${spring-boot.version}"}</version></plugin></plugins></build>
</project>
`
  const TREE = `com.acme:shop:jar:1.0.0
+- org.springframework.boot:spring-boot-starter-web:jar:4.2.0:compile
|  +- org.springframework:spring-webmvc:jar:7.1.0:compile
|  \\- (org.springframework:spring-core:jar:7.1.0:compile - omitted for duplicate)
+- org.springframework.boot:spring-boot-starter-oauth2-resource-server:jar:4.2.0:compile
|  \\- org.springframework.security:spring-security-oauth2-jose:jar:7.1.0:compile
\\- com.tngtech.archunit:archunit-junit5:jar:1.3.0:test
`
  const stack = () => (cfg.catalog as Record<string, Record<string, unknown>>).stack ?? {}
  const manifest = (body: Parameters<typeof POM>[0]) => {
    const file = path.join(temp("sdd-spring-pom-"), "pom.xml")
    writeFileSync(file, POM(body))
    return checkManifest(file, { ...stack(), manifest: "app/pom.xml" })
  }
  const tree = (text: string) => {
    const file = path.join(temp("sdd-spring-tree-"), "tree.txt")
    writeFileSync(file, text)
    return checkTree(file, stack())
  }

  test("a manifest and tree of one Spring Boot pass", () => {
    expect(manifest({})).toEqual([])
    expect(tree(TREE)).toEqual([])
  })

  test("a version written on what the BOM manages is refused", () => {
    const deps = "<dependency><groupId>org.springframework.security</groupId><artifactId>spring-security-core</artifactId><version>6.5.0</version></dependency>"
    expect(manifest({ deps })).toEqual(["org.springframework.security:spring-security-core: states version '6.5.0'; versions of this family come from the BOM only"])
  })

  test("the parent, a second import, a plugin on its own version are refused", () => {
    const parent = "<parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>4.2.0</version></parent>"
    expect(manifest({ parent })).toContain("org.springframework.boot:spring-boot-starter-parent: not part of this stack (declared as parent)")
    const again = "<dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-dependencies</artifactId><version>4.1.3</version><type>pom</type><scope>import</scope></dependency>"
    expect(manifest({ boms: again })[0]).toContain("must be imported exactly once in dependencyManagement (found 2)")
    expect(manifest({ plugin: "4.1.3" })).toEqual([
      "plugin org.springframework.boot:spring-boot-maven-plugin: version '4.1.3' must be the same expression as org.springframework.boot:spring-boot-dependencies ('${spring-boot.version}')",
    ])
  })

  test("Quarkus, Testcontainers, Docker Compose and Keycloak's adapters are not part of it", () => {
    const deps = [
      ["io.quarkus", "quarkus-rest"],
      ["org.testcontainers", "postgresql"],
      ["org.springframework.boot", "spring-boot-docker-compose"],
      ["org.keycloak", "keycloak-spring-boot-starter"],
    ]
      .map(([group, artifact]) => `<dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId><version>1.0</version></dependency>`)
      .join("")
    const found = manifest({ deps })
    for (const coordinate of ["io.quarkus:quarkus-rest", "org.testcontainers:postgresql", "org.springframework.boot:spring-boot-docker-compose", "org.keycloak:keycloak-spring-boot-starter"])
      expect(found).toContain(`${coordinate}: not part of this stack`)
  })

  test("a second Spring Boot or Spring Framework version in the tree is refused", () => {
    expect(tree(`${TREE}\\- org.springframework:spring-context:jar:6.2.8:compile\n`)[0]).toStartWith("org.springframework: 2 versions in the stack")
    expect(tree(`${TREE}\\- org.springframework.boot:spring-boot-autoconfigure:jar:3.5.0:compile\n`)[0]).toStartWith("org.springframework.boot: 2 versions in the stack")
  })
})

// The architecture test the scaffold task installs, run for real: it needs Java 21+ and Maven, which CI does not have,
// so it runs only with SDD_MAVEN_TESTS=1 (it was run that way when the stack was added).
describe.skipIf(!process.env.SDD_MAVEN_TESTS)("the architecture test with Maven", () => {
  const POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.acme</groupId><artifactId>shop</artifactId><version>1.0.0</version>
  <properties><maven.compiler.release>21</maven.compiler.release><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>
  <dependencies>
    <dependency><groupId>com.tngtech.archunit</groupId><artifactId>archunit-junit5</artifactId><version>1.3.0</version><scope>test</scope></dependency>
    <dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>5.11.3</version><scope>test</scope></dependency>
  </dependencies>
  <build><plugins><plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-surefire-plugin</artifactId><version>3.5.2</version></plugin></plugins></build>
</project>
`
  const SOURCES: Record<string, string> = {
    "Application.java": "package com.acme.shop;\npublic class Application {}\n",
    "shared/Money.java": "package com.acme.shop.shared;\npublic record Money(long cents) {}\n",
    "orders/domain/Order.java": "package com.acme.shop.orders.domain;\nimport com.acme.shop.shared.Money;\npublic record Order(String id, Money total) {}\n",
    "orders/application/PlaceOrder.java":
      "package com.acme.shop.orders.application;\nimport com.acme.shop.orders.domain.Order;\npublic class PlaceOrder {\n  public interface Orders { void save(Order order); }\n  private final Orders orders;\n  public PlaceOrder(Orders orders) { this.orders = orders; }\n  public void place(Order order) { orders.save(order); }\n}\n",
    "orders/infrastructure/MemoryOrders.java":
      "package com.acme.shop.orders.infrastructure;\nimport com.acme.shop.orders.application.PlaceOrder;\nimport com.acme.shop.orders.domain.Order;\npublic class MemoryOrders implements PlaceOrder.Orders { public void save(Order order) {} }\n",
    "orders/api/OrderController.java":
      "package com.acme.shop.orders.api;\nimport com.acme.shop.orders.application.PlaceOrder;\npublic class OrderController { private final PlaceOrder placeOrder; public OrderController(PlaceOrder p) { this.placeOrder = p; } }\n",
  }

  test("a slice that keeps the rules passes; a domain class that knows a use case fails", async () => {
    const project = temp("sdd-spring-maven-")
    Bun.spawnSync(["git", "init", "-q"], { cwd: project })
    await initProject(project, "spring", "Shop", "com.acme.shop", false, "example/model-1")
    const main = path.join(project, "app", "src", "main", "java", "com", "acme", "shop")
    const tests = path.join(project, "app", "src", "test", "java", "com", "acme", "shop")
    for (const [rel, text] of Object.entries(SOURCES)) {
      mkdirSync(path.dirname(path.join(main, rel)), { recursive: true })
      writeFileSync(path.join(main, rel), text)
    }
    mkdirSync(tests, { recursive: true })
    cpSync(path.join(project, "_reference", "stack", "ArchitectureTest.java"), path.join(tests, "ArchitectureTest.java"))
    writeFileSync(path.join(project, "app", "pom.xml"), POM)
    const maven = () => Bun.spawnSync(["mvn", "-q", "-B", "-f", "app/pom.xml", "test", "-Dtest=ArchitectureTest"], { cwd: project })
    const report = () => readFileSync(path.join(project, "app", "target", "surefire-reports", "TEST-com.acme.shop.ArchitectureTest.xml"), "utf8")
    expect(maven().exitCode).toBe(0)
    expect(report()).toContain('tests="13" errors="0" skipped="0" failures="0"')
    writeFileSync(path.join(main, "orders", "domain", "Leak.java"), "package com.acme.shop.orders.domain;\nimport com.acme.shop.orders.application.PlaceOrder;\npublic class Leak { PlaceOrder useCase; }\n")
    expect(maven().exitCode).not.toBe(0)
    expect(report()).toContain('failures="1"')
  }, 300_000)
})
