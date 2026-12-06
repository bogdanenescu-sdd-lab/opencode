import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { load, newTask, validate } from "../src/backlog.js"
import { checkFile } from "../src/catalog/bpmn_check.js"
import { loadConfig } from "../src/config.js"
import { ContextBuilder } from "../src/context.js"
import { classify } from "../src/layout.js"
import { problems } from "../src/rules.js"
import { initProject } from "../src/scaffold.js"

// The Quarkus + Quinoa stack (ST-1): gen-harness's quarkus-react-pg on top of the web base. Ported from gen-harness's
// test_stack (StackProfile) and test_process_gate; the stack's gates themselves are checked with the D4 samples.
const FIXTURES = path.join(import.meta.dir, "fixtures", "config")

const made: string[] = []
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

function temp(prefix: string) {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  made.push(folder)
  return folder
}

describe("the configuration of gen-harness's quarkus-react-pg", () => {
  // Lists whose order changes nothing: every item is checked, or appended to a command line, or matched as a set.
  const SETS = [
    "sandbox.write_paths",
    "sandbox.env_allow",
    "backlog_rules.slices.shared_paths",
    "layout.managed_roots",
    "gates.forbidden_patterns",
    "gates.plugins",
    "gates.plugin_gates",
    "scaffold.ignore",
  ]

  test("the same, apart from what the port and the shared base change on purpose", async () => {
    const root = temp("sdd-quarkus-config-")
    cpSync(path.join(FIXTURES, "quarkus-react-pg", ".harness"), path.join(root, ".harness"), { recursive: true })
    const file = path.join(root, ".harness", "project.yaml")
    writeFileSync(file, readFileSync(file, "utf8").replace(/^profile: .*$/m, "profile: quarkus-quinoa"))
    const loaded = await loadConfig(root)
    const cfg = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(loaded).filter(([key]) => !key.startsWith("_")))))
    const expected = await Bun.file(path.join(FIXTURES, "quarkus-react-pg", "expected.json")).json()
    const services = ["database", "identity provider"]
    const changed = {
      profile: "quarkus-quinoa",
      // gen-harness's Bash(...) entries for Claude Code, as the worker agent's commands (HX-8b).
      "adapters.opencode.shell": ["mvn *", "npm --prefix app/src/main/webui *", "git status *", "git diff *", "ls *"],
      // Services from the environment instead of Dev Services, and the realm loaded by the base's script (ST-0).
      "sandbox.env_allow": [...expected.sandbox.env_allow, "PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "KEYCLOAK_URL", "KEYCLOAK_ADMIN_USER", "KEYCLOAK_ADMIN_PASSWORD"],
      "gates.requires": { suite: services, full: services },
      "gates.commands.suite": `node ci/scripts/keycloak-import.mjs && ${expected.gates.commands.suite}`,
      "gates.commands.full": `node ci/scripts/keycloak-import.mjs && ${expected.gates.commands.full}`,
      "backlog_rules.always_locked": ["ci/scripts/keycloak-import.mjs", ...expected.backlog_rules.always_locked],
      "scaffold.files": {
        ...expected.scaffold.files,
        // sources are relative to the package that names them
        "_reference/rules/pipelines.md": "rules/pipelines.md",
        "_reference/stack/dependency-cruiser.cjs": "stack/dependency-cruiser.cjs",
        "ci/scripts/keycloak-import.mjs": "stack/keycloak-import.mjs",
      },
      preflight: [
        ...cfg.preflight.filter((check: { name: string }) => ["node 26", ...services].includes(check.name)),
        ...expected.preflight.filter((check: { name: string }) => check.name.startsWith("java") || check.name.startsWith("maven")),
      ],
    }
    for (const [at, value] of Object.entries(changed)) set(expected, at, value)
    for (const at of SETS) for (const side of [cfg, expected]) set(side, at, sorted(get(side, at)))
    // The first role a file matches decides; checked below with a file of every role.
    for (const side of [cfg, expected]) set(side, "layout.roles", sorted(get(side, "layout.roles")))
    expect(cfg).toEqual(expected)
  })

  test("every file gets the role it got with gen-harness", async () => {
    const recorded = await Bun.file(path.join(FIXTURES, "quarkus-react-pg", "expected.json")).json()
    const root = temp("sdd-quarkus-roles-")
    await initProject(root, "quarkus-quinoa", "Leave requests", "com.acme.leave", false, "example/model-1")
    const cfg = await loadConfig(root)
    const base = "app/src/main/java/com/acme/leave"
    const files = [
      `${base}/orders/domain/Order.java`, `${base}/orders/application/PlaceOrder.java`, `${base}/orders/infrastructure/OrderRepository.java`,
      `${base}/orders/api/OrderResource.java`, `${base}/orders/rules/Discount.java`, `${base}/shared/Money.java`,
      "app/src/main/resources/com/acme/leave/orders/rules/Discount.drl", "app/src/main/resources/processes/orders/fulfil.bpmn20.xml",
      "app/src/main/resources/db/migration/V1__orders.sql", "app/src/main/resources/application.properties", "app/src/main/docker/Dockerfile.jvm",
      "app/src/test/java/com/acme/leave/ArchitectureTest.java", "app/src/test/java/com/acme/leave/orders/OrderTest.java", "app/src/test/resources/x.json",
      "app/src/main/webui/src/features/orders/List.tsx", "app/src/main/webui/src/shared/http.ts", "app/src/main/webui/src/main.tsx",
      "app/src/main/webui/e2e/orders/list.spec.ts", "app/src/main/webui/public/icon.svg", "app/src/main/webui/package.json",
      "app/src/main/webui/.dependency-cruiser.cjs", "app/pom.xml", "app/mvnw", "app/.mvn/wrapper/maven-wrapper.properties", "app/.gitignore",
      ".gitlab-ci.yml", "ci/build.yml", "ci/scripts/keycloak-import.mjs", "deploy/keycloak/realm.json", "deploy/k8s/app.yaml",
      "app/stray.txt",
    ]
    const gen = { ...cfg, layout: { ...(cfg.layout as Record<string, unknown>), roles: recorded.layout.roles } }
    const ours = files.map((file) => [file, classify(file, cfg)[0]])
    expect(ours).toEqual(files.map((file) => [file, classify(file, gen)[0]]))
    expect(ours.filter(([, role]) => role === undefined)).toEqual([["app/stray.txt", undefined]])
  })
})

// Ported from gen-harness test_stack.StackProfile.
describe("the stack in a project", () => {
  let root = ""
  let cfg: Record<string, unknown> = {}
  beforeAll(async () => {
    root = temp("sdd-quarkus-")
    Bun.spawnSync(["git", "init", "-q"], { cwd: root })
    await initProject(root, "quarkus-quinoa", "Shop", "com.acme.shop", false, "example/model-1")
    cfg = await loadConfig(root)
  })

  test("the coherence gate is required and configured for one Quarkus", () => {
    const shape = cfg as unknown as {
      backlog_rules: { required_gates: Record<string, string[]>; gate_profiles: { slice: string[] } }
      catalog: { stack: { boms: string[]; one_version: string[]; managed: string[]; forbidden: string[] } }
      gates: { commands: { stacktree: string } }
    }
    for (const kind of ["implement", "integration", "scaffold"]) expect(shape.backlog_rules.required_gates[kind]).toContain("stack")
    const slice = shape.backlog_rules.gate_profiles.slice
    expect(slice.indexOf("stacktree")).toBeLessThan(slice.indexOf("stack"))
    const stack = shape.catalog.stack
    expect(stack.boms).toEqual(["io.quarkus.platform:quarkus-bom"])
    expect(stack.one_version).toContain("io.quarkus")
    for (const family of ["org.drools", "org.flowable", "org.keycloak"]) expect(stack.managed).toContain(family)
    expect(stack.forbidden.some((item) => item.startsWith("org.springframework"))).toBe(true)
    expect(shape.gates.commands.stacktree).toContain("-Dverbose")
  })

  test("the rules of each engine load only where they are needed", () => {
    expect(problems(root, cfg)).toEqual([])
    const builder = new ContextBuilder(root, cfg)
    const task = (fields: Record<string, unknown>) =>
      newTask({ id: "ABC-01", title: "t", phase: 1, kind: "implement", goal: "g", acceptance: ["a"], gates: ["scope"], slice: "orders", tests: "x", ...fields })
    const paths = ["app/src/main/java/com/acme/shop/orders/**"]
    const plain = builder.build("implement", task({ paths }), {})
    for (const topic of ["### processes", "### business-rules", "### identity", "### stack", "### ui", "### database"])
      expect(plain).not.toContain(topic)
    const process = builder.build("implement", task({ paths: [...paths, "app/src/main/resources/processes/orders/**"] }), {})
    expect(process).toContain("### processes")
    expect(process).toContain("JtaProcessEngineConfiguration")
    const asked = builder.build("implement", task({ paths, topics: ["business-rules", "identity"] }), {})
    expect(asked).toContain("### business-rules")
    expect(asked).toContain("### identity")
    expect(asked).not.toContain("### processes")
    // The stack's own UI and identity rules, not the base's.
    const ui = builder.build("implement", task({ kind: "ui", paths: ["app/src/main/webui/src/features/orders/**"] }), {})
    expect(ui).toContain("### ui")
    expect(asked).toContain("quarkus-oidc")
    expect(builder.identity()).toContain("a single Quarkus version")
  })

  test("slices may hold processes and rules, and the realm is shared", async () => {
    const backlog = {
      tasks: [
        {
          id: "SHP-02", title: "fulfil order", phase: 1, kind: "implement", goal: "g", acceptance: ["a"],
          slice: "orders", tests: "com/acme/shop/orders/**/*Test", topics: ["processes", "business-rules"],
          spec: ["02_specs/output/orders.md#fulfil"],
          paths: ["app/src/main/java/com/acme/shop/orders/**", "app/src/test/java/com/acme/shop/orders/**",
            "app/src/main/resources/processes/orders/**", "app/src/main/resources/com/acme/shop/orders/**", "deploy/keycloak/**"],
        },
        {
          id: "SHP-03", title: "unknown topic", phase: 1, kind: "implement", goal: "g", acceptance: ["a"],
          slice: "orders", tests: "x", topics: ["no-such-topic"], paths: ["app/src/main/resources/processes/billing/**"],
        },
      ],
    }
    writeFileSync(path.join(root, "03_backlog", "backlog.yaml"), JSON.stringify(backlog))
    writeFileSync(
      path.join(root, "02_specs", "output", "orders.md"),
      "Status: approved\n\n# Orders\n\n## Fulfil {#fulfil}\n**Covers:** req-x\n**Behaviour:** Given x, when y, then z.\n**Acceptance:**\n- z holds\n",
    )
    const found = await validate(root, await load(root, cfg), cfg)
    expect(found.filter((problem) => problem.startsWith("SHP-02"))).toEqual([])
    expect(found.some((problem) => problem.includes("topic 'no-such-topic' has no file"))).toBe(true)
    expect(found.some((problem) => problem.includes("SHP-03") && problem.includes("outside slice 'orders'"))).toBe(true)
  })

  test("the architecture test keeps the engines behind ports", () => {
    const arch = readFileSync(path.join(root, "_reference", "stack", "ArchitectureTest.java"), "utf8")
    for (const rule of ["processEngineStaysBehindPorts", "ruleEngineStaysBehindPorts", "identityProviderStaysAtTheEdge", "rulesKnowOnlyTheDomain", "slicesDoNotDependOnEachOther"])
      expect(arch).toContain(rule)
    expect(arch.split("{").length).toBe(arch.split("}").length)
    expect(arch.split("(").length).toBe(arch.split(")").length)
  })

  test("the realm import is installed and locked, and the suites run it first", () => {
    expect(readFileSync(path.join(root, "ci", "scripts", "keycloak-import.mjs"), "utf8")).toContain("partialImport")
    const commands = (cfg as unknown as { gates: { commands: { suite: string; full: string } } }).gates.commands
    for (const command of [commands.suite, commands.full]) expect(command).toStartWith("node ci/scripts/keycloak-import.mjs && ")
    expect((cfg.backlog_rules as Record<string, string[]>).always_locked).toContain("ci/scripts/keycloak-import.mjs")
  })
})

// The architecture test the scaffold task installs, run for real: it needs Java 21 and Maven, which CI does not have,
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
    "shared/Money.java": "package com.acme.shop.shared;\npublic record Money(long cents) {}\n",
    "orders/domain/Order.java": "package com.acme.shop.orders.domain;\nimport com.acme.shop.shared.Money;\npublic record Order(String id, Money total) {}\n",
    "orders/application/PlaceOrder.java":
      "package com.acme.shop.orders.application;\nimport com.acme.shop.orders.domain.Order;\npublic class PlaceOrder {\n  public interface Orders { void save(Order order); }\n  private final Orders orders;\n  public PlaceOrder(Orders orders) { this.orders = orders; }\n  public void place(Order order) { orders.save(order); }\n}\n",
    "orders/infrastructure/MemoryOrders.java":
      "package com.acme.shop.orders.infrastructure;\nimport com.acme.shop.orders.application.PlaceOrder;\nimport com.acme.shop.orders.domain.Order;\npublic class MemoryOrders implements PlaceOrder.Orders { public void save(Order order) {} }\n",
    "orders/api/OrderResource.java":
      "package com.acme.shop.orders.api;\nimport com.acme.shop.orders.application.PlaceOrder;\npublic class OrderResource { private final PlaceOrder placeOrder; public OrderResource(PlaceOrder p) { this.placeOrder = p; } }\n",
  }

  test("a slice that keeps the rules passes; a domain class that knows a use case fails", async () => {
    const root = temp("sdd-quarkus-maven-")
    Bun.spawnSync(["git", "init", "-q"], { cwd: root })
    await initProject(root, "quarkus-quinoa", "Shop", "com.acme.shop", false, "example/model-1")
    const main = path.join(root, "app", "src", "main", "java", "com", "acme", "shop")
    const tests = path.join(root, "app", "src", "test", "java", "com", "acme", "shop")
    for (const [rel, text] of Object.entries(SOURCES)) {
      mkdirSync(path.dirname(path.join(main, rel)), { recursive: true })
      writeFileSync(path.join(main, rel), text)
    }
    mkdirSync(tests, { recursive: true })
    cpSync(path.join(root, "_reference", "stack", "ArchitectureTest.java"), path.join(tests, "ArchitectureTest.java"))
    writeFileSync(path.join(root, "app", "pom.xml"), POM)
    const maven = () => Bun.spawnSync(["mvn", "-q", "-B", "-f", "app/pom.xml", "test", "-Dtest=ArchitectureTest"], { cwd: root })
    const report = () => readFileSync(path.join(root, "app", "target", "surefire-reports", "TEST-com.acme.shop.ArchitectureTest.xml"), "utf8")
    expect(maven().exitCode).toBe(0)
    expect(report()).toContain('tests="12" errors="0" skipped="0" failures="0"')
    writeFileSync(path.join(main, "orders", "domain", "Leak.java"), "package com.acme.shop.orders.domain;\nimport com.acme.shop.orders.application.PlaceOrder;\npublic class Leak { PlaceOrder useCase; }\n")
    expect(maven().exitCode).not.toBe(0)
    expect(report()).toContain('failures="1"')
  }, 300_000)
})

// Ported from gen-harness test_process_gate: the only code a process definition may run is an injected bean.
describe("the process gate", () => {
  const XML = (body: string, process = "") =>
    `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:flowable="http://flowable.org/bpmn" targetNamespace="x">
<process id="p" isExecutable="true">${process}<startEvent id="s"/><sequenceFlow id="f1" sourceRef="s" targetRef="t"/>${body}
<sequenceFlow id="f2" sourceRef="t" targetRef="e"/><endEvent id="e"/></process></definitions>`
  const BEAN = '<serviceTask id="t" flowable:delegateExpression="${fulfilOrder}"/>'
  const found = (body: string, cfg: Record<string, unknown> = {}, process = "") => {
    const file = path.join(temp("sdd-bpmn-"), "x.bpmn20.xml")
    writeFileSync(file, XML(body, process))
    return checkFile(file, "x.bpmn20.xml", cfg)
  }

  test("every other way to run code is refused", () => {
    const refused: Record<string, [string, string]> = {
      class: ['<serviceTask id="t" flowable:class="com.acme.X"/>', "names a class"],
      "script task": ['<scriptTask id="t" scriptFormat="groovy"><script>"id".execute()</script></scriptTask>', "script task 't' runs code that no gate sees"],
      "shell task": ['<serviceTask id="t" flowable:type="shell"/>', "built-in type 'shell'"],
      "http task": ['<serviceTask id="t" flowable:type="http"/>', "built-in type 'http'"],
      "mail send task": ['<sendTask id="t" flowable:type="mail"/>', "built-in type 'mail'"],
      "free expression": ['<serviceTask id="t" flowable:expression="${orders.ship(execution)}"/>', "runs a free expression"],
      "delegate expression that is more than a bean": [`<serviceTask id="t" flowable:delegateExpression="\${factory.make('x')}"/>`, "names one bean"],
      "execution listener with a class": [BEAN.replace("/>", '><extensionElements><flowable:executionListener event="start" class="com.acme.L"/></extensionElements></serviceTask>'), "executionListener must call an injected bean"],
      "task listener with an expression": ['<userTask id="t" flowable:assignee="a"><extensionElements><flowable:taskListener event="create" expression="${x.run()}"/></extensionElements></userTask>', "taskListener must call an injected bean"],
      "reflection in a condition": [BEAN.replace('id="t"', `id="t" flowable:skipExpression="\${''.getClass().forName('java.lang.Runtime')}"`), "reaches for reflection or the runtime"],
    }
    for (const [label, [body, message]] of Object.entries(refused)) expect([label, found(body).some((problem) => problem.includes(message))]).toEqual([label, true])
  })

  test("a listener on the process itself is judged too", () => {
    const listener = '<extensionElements><flowable:executionListener event="end" class="com.acme.L"/></extensionElements>'
    expect(found(BEAN, {}, listener).some((problem) => problem.includes("executionListener must call an injected bean"))).toBe(true)
  })

  test("beans, conditions and user tasks pass", () => {
    const fine = {
      bean: BEAN,
      "bean with a bean listener": BEAN.replace("/>", '><extensionElements><flowable:executionListener event="start" delegateExpression="${auditStart}"/></extensionElements></serviceTask>'),
      "user task with a bean listener": '<userTask id="t" flowable:candidateGroups="clerks"><extensionElements><flowable:taskListener event="create" delegateExpression="${notifyClerks}"/></extensionElements></userTask>',
      "skip condition with a method call": BEAN.replace('id="t"', 'id="t" flowable:skipExpression="${order.isPaid() and amount > 100}"'),
    }
    for (const [label, body] of Object.entries(fine)) expect([label, found(body)]).toEqual([label, []])
  })

  test("a project may open what it needs", () => {
    expect(found('<serviceTask id="t" flowable:type="http"/>', { allow_task_types: ["http"] })).toEqual([])
    expect(found('<scriptTask id="t" scriptFormat="juel"><script>${a + b}</script></scriptTask>', { allow_scripts: true })).toEqual([])
    expect(found('<serviceTask id="t" flowable:class="com.acme.X"/>', { require_delegate_expression: false })).toEqual([])
  })
})

function get(value: Record<string, unknown>, at: string): unknown {
  return at.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], value)
}

/** Sets a dotted path; a key may contain dots only as the last part of `scaffold.files`. */
function set(value: Record<string, unknown>, at: string, to: unknown) {
  const keys = at.split(".")
  const parent = keys.slice(0, -1).reduce<Record<string, unknown>>((node, key) => node[key] as Record<string, unknown>, value)
  parent[keys.at(-1) as string] = to
}

function sorted(list: unknown) {
  return [...(list as unknown[])].sort((a, b) => canonical(a).localeCompare(canonical(b)))
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object")
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${key}:${canonical(item)}`).join(",")}}`
  return JSON.stringify(value)
}
