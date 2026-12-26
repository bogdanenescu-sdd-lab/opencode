import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { newTask } from "../src/backlog.js"
import { gate as migrationsGate } from "../src/catalog/migration_order.js"
import { check as npmCheck } from "../src/catalog/npm_coherence.js"
import { parseLcov } from "../src/catalog/changed_line_coverage.js"
import { loadConfig } from "../src/config.js"
import { classify } from "../src/layout.js"
import { make } from "../src/reporters.js"
import { applies, load as loadTopics, problems } from "../src/rules.js"
import { initProject } from "../src/scaffold.js"

// The Node stack (ST-4): NestJS and React in one npm workspace on top of the web base. Its "one stack" gate is the
// engine's npm gate over the workspace's lock file; the samples below are its baseline, checked against what npm,
// NestJS, Vitest and dependency-cruiser really do in the opt-in test at the end.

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

let root = ""
let cfg: Record<string, unknown> = {}
beforeAll(async () => {
  root = temp("sdd-node-")
  git(root, "init", "-q")
  await initProject(root, "node", "Shop", "", false, "example/model-1")
  cfg = await loadConfig(root)
})

describe("the stack in a project", () => {
  test("init writes its rules and a valid configuration on top of the base", () => {
    for (const rel of ["_reference/rules/backend.md", "_reference/stack/api-dependency-cruiser.cjs", "_reference/stack/dependency-cruiser.cjs", "ci/scripts/keycloak-import.mjs"])
      expect([rel, existsSync(path.join(root, rel))]).toEqual([rel, true])
    expect(problems(root, cfg)).toEqual([])
    const shape = cfg as unknown as {
      catalog: { npm: { single: string[]; forbidden: string[] } }
      gates: { commands: { suite: string } }
      preflight: { name: string }[]
    }
    expect(shape.catalog.npm.single).toEqual(expect.arrayContaining(["react", "@nestjs/core", "pg"]))
    expect(shape.catalog.npm.forbidden).toEqual(expect.arrayContaining(["vue", "typeorm", "testcontainers"]))
    expect(shape.gates.commands.suite).toStartWith("node ci/scripts/keycloak-import.mjs && ")
    expect(shape.preflight.map((check) => check.name)).toEqual(["node 26", "database", "identity provider", "npm 11+"])
  })

  test("each topic loads for its tasks only", () => {
    const topics = loadTopics(root, cfg)
    const loaded = (task: { kind: string; paths: string[] }) => topics.filter((topic) => applies(topic, task)).map((topic) => topic.name).sort()
    expect(loaded({ kind: "implement", paths: ["api/src/features/orders/**"] })).toEqual(["backend"])
    expect(loaded({ kind: "ui", paths: ["web/src/features/orders/**"] })).toEqual(["ui"])
    expect(loaded({ kind: "implement", paths: ["api/migrations/**"] })).toEqual(["backend", "database"])
  })

  test("every file of the layout has its role, and a stray file has none", () => {
    const files: Record<string, string | undefined> = {
      "api/package.json": "api-configuration",
      "api/.dependency-cruiser.cjs": "api-boundaries",
      "api/src/main.ts": "entry-point",
      "api/src/app.module.ts": "root-module",
      "api/src/features/orders/orders.module.ts": "slice-module",
      "api/src/features/orders/domain/order.ts": "domain",
      "api/src/features/orders/application/place-order.ts": "application",
      "api/src/features/orders/application/place-order.test.ts": "application",
      "api/src/features/orders/infrastructure/pg-orders.ts": "infrastructure",
      "api/src/features/orders/api/orders.controller.ts": "api",
      "api/src/shared/auth/roles.guard.ts": "shared",
      "api/migrations/20261206072752498_add-orders.sql": "migration",
      "web/src/features/orders/OrderList.tsx": "ui-feature",
      "web/package.json": "ui-configuration",
      "deploy/keycloak/realm.json": "realm",
      ".gitlab-ci.yml": "pipeline",
      "api/src/features/orders/billing.module.ts": undefined,
      "api/src/stray.ts": undefined,
    }
    expect(Object.fromEntries(Object.keys(files).map((file) => [file, classify(file, cfg)[0]]))).toEqual(files)
  })
})

describe("one stack: the npm gate over the workspace", () => {
  const npm = () => (cfg.catalog as Record<string, Record<string, unknown>>).npm ?? {}
  const MANIFEST = { name: "shop", version: "1.0.0", private: true, workspaces: ["api", "web"], devDependencies: { typescript: "6.0.3" } }
  const lock = (extra: Record<string, unknown> = {}) => ({
    name: "shop",
    lockfileVersion: 3,
    packages: {
      "": { name: "shop", version: "1.0.0", workspaces: ["api", "web"], devDependencies: { typescript: "6.0.3" } },
      api: { name: "api", version: "1.0.0", dependencies: { "@nestjs/core": "12.6.3", pg: "8.23.1" } },
      web: { name: "web", version: "1.0.0", dependencies: { react: "19.2.1" } },
      "node_modules/api": { resolved: "api", link: true },
      "node_modules/web": { resolved: "web", link: true },
      "node_modules/@nestjs/core": { version: "12.6.3" },
      "node_modules/@nestjs/common": { version: "12.6.3" },
      "node_modules/pg": { version: "8.23.1" },
      "node_modules/react": { version: "19.2.1" },
      "node_modules/typescript": { version: "6.0.3", dev: true },
      ...extra,
    },
  })

  test("one NestJS, one React and no forbidden package pass", () => {
    expect(npmCheck(MANIFEST, lock(), npm())).toEqual([])
  })

  test("a second NestJS version, an ORM and a second framework are refused", () => {
    expect(
      npmCheck(
        MANIFEST,
        lock({
          "api/node_modules/@nestjs/common": { version: "11.1.6" },
          "node_modules/typeorm": { version: "0.3.27" },
          "node_modules/koa": { version: "3.1.1" },
        }),
        npm(),
      ),
    ).toEqual(["@nestjs/common: 2 versions installed: 11.1.6 (1 place(s)), 12.6.3 (1 place(s))", "koa: not part of this stack", "typeorm: not part of this stack"])
  })
})

describe("node-pg-migrate migrations", () => {
  const settings = { catalog: { migrations: { dir: "api/migrations", pattern: "^(\\d{17})_[a-z0-9-]+\\.sql$" } } }
  const TASK = newTask({ id: "SHP-01", title: "t", phase: 1, kind: "implement", goal: "g" })

  test("a new migration is newer; an edited one, an older one and a millisecond-only name are refused", () => {
    const at = temp("sdd-pgm-")
    git(at, "init", "-q")
    write(at, { "api/migrations/20261201120000000_init.sql": "-- Up Migration\nCREATE TABLE a (id int PRIMARY KEY);\n-- Down Migration\nDROP TABLE a;\n" })
    git(at, "add", "-A")
    git(at, "commit", "-qm", "start")
    const start = git(at, "rev-parse", "HEAD")
    const run = (changed: string[]) => migrationsGate({ task: TASK, changed, lockedChanged: [], root: at, checkpoint: start, cfg: settings })
    write(at, { "api/migrations/20261206120000000_add-orders.sql": "-- Up Migration\n-- Down Migration\n" })
    expect(run(["api/migrations/20261206120000000_add-orders.sql"]).ok).toBe(true)
    write(at, { "api/migrations/20261201120000000_init.sql": "-- edited\n", "api/migrations/20261101120000000_late.sql": "x\n", "api/migrations/1796542072838_ms.sql": "x\n" })
    expect(
      run(["api/migrations/20261201120000000_init.sql", "api/migrations/20261101120000000_late.sql", "api/migrations/1796542072838_ms.sql"]).detail.split("\n"),
    ).toEqual([
      "api/migrations/1796542072838_ms.sql: does not match ^(\\d{17})_[a-z0-9-]+\\.sql$",
      "api/migrations/20261201120000000_init.sql: an existing migration was changed or removed (add a new migration instead)",
      "new migration version 20261101120000000 is not newer than existing version 20261206120000000",
    ])
  })
})

// The workspace the scaffold task builds, for real: it needs npm and the registry, which CI's unit tests do not use,
// so it runs only with SDD_NODE_TESTS=1 (it was run that way when the stack was added).
describe.skipIf(!process.env.SDD_NODE_TESTS)("with npm, NestJS and Vitest", () => {
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
  const SOURCES: Record<string, string> = {
    "package.json": json({
      name: "shop",
      version: "1.0.0",
      private: true,
      workspaces: ["api"],
      devDependencies: { typescript: "6.0.3", "dependency-cruiser": "18.9.0", prettier: "3.10.2" },
    }),
    "api/package.json": json({
      name: "api",
      version: "1.0.0",
      private: true,
      type: "module",
      scripts: { build: "tsc -p tsconfig.build.json", test: "vitest run", arch: "depcruise src --config .dependency-cruiser.cjs" },
      dependencies: { "@nestjs/common": "12.6.3", "@nestjs/core": "12.6.3", "@nestjs/platform-express": "12.6.3", "reflect-metadata": "0.2.2", rxjs: "7.8.2", pg: "8.23.1" },
      devDependencies: {
        "@nestjs/testing": "12.6.3",
        "@swc/core": "1.16.30",
        "@types/node": "26.6.11",
        "@types/pg": "8.23.1",
        "@types/supertest": "7.2.1",
        "@vitest/coverage-v8": "5.1.2",
        supertest: "7.3.2",
        "unplugin-swc": "2.0.0",
        vitest: "5.1.2",
      },
    }),
    "api/tsconfig.json": json({
      compilerOptions: {
        target: "es2024",
        module: "nodenext",
        moduleResolution: "nodenext",
        strict: true,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        skipLibCheck: true,
        outDir: "dist",
        rootDir: "src",
        types: ["node"],
      },
      include: ["src"],
    }),
    "api/tsconfig.build.json": json({ extends: "./tsconfig.json", exclude: ["src/**/*.test.ts"] }),
    "api/vitest.config.ts":
      'import swc from "unplugin-swc"\nimport { defineConfig } from "vitest/config"\n\nexport default defineConfig({\n  plugins: [swc.vite({ module: { type: "es6" } })],\n  test: {\n    include: ["src/**/*.test.ts"],\n    reporters: ["default", "junit"],\n    outputFile: { junit: "test-results/junit.xml" },\n    coverage: { provider: "v8", reporter: ["lcov"], reportsDirectory: "coverage", include: ["src/**/*.ts"] },\n  },\n})\n',
    "api/src/shared/money.ts": "export type Money = { readonly cents: number }\n",
    "api/src/features/orders/domain/order.ts":
      'import type { Money } from "../../../shared/money.js"\n\nexport class Order {\n  constructor(\n    readonly id: string,\n    readonly total: Money,\n  ) {\n    if (total.cents < 0) throw new Error("negative total")\n  }\n}\n',
    "api/src/features/orders/application/place-order.ts":
      'import { Inject, Injectable } from "@nestjs/common"\nimport type { Order } from "../domain/order.js"\n\nexport interface Orders {\n  save(order: Order): Promise<void>\n}\nexport const ORDERS = Symbol("Orders")\n\n@Injectable()\nexport class PlaceOrder {\n  constructor(@Inject(ORDERS) private readonly orders: Orders) {}\n\n  async handle(order: Order) {\n    await this.orders.save(order)\n  }\n}\n',
    "api/src/features/orders/infrastructure/memory-orders.ts":
      'import type { Orders } from "../application/place-order.js"\nimport type { Order } from "../domain/order.js"\n\nexport class MemoryOrders implements Orders {\n  readonly saved: Order[] = []\n  async save(order: Order) {\n    this.saved.push(order)\n  }\n}\n',
    "api/src/features/orders/api/orders.controller.ts":
      'import { Body, Controller, Post } from "@nestjs/common"\nimport { PlaceOrder } from "../application/place-order.js"\nimport { Order } from "../domain/order.js"\n\n@Controller("orders")\nexport class OrdersController {\n  constructor(private readonly placeOrder: PlaceOrder) {}\n\n  @Post()\n  async place(@Body() body: { id: string; cents: number }) {\n    await this.placeOrder.handle(new Order(body.id, { cents: body.cents }))\n    return { id: body.id }\n  }\n}\n',
    "api/src/features/orders/orders.module.ts":
      'import { Module } from "@nestjs/common"\nimport { OrdersController } from "./api/orders.controller.js"\nimport { ORDERS, PlaceOrder } from "./application/place-order.js"\nimport { MemoryOrders } from "./infrastructure/memory-orders.js"\n\n@Module({ controllers: [OrdersController], providers: [PlaceOrder, { provide: ORDERS, useClass: MemoryOrders }] })\nexport class OrdersModule {}\n',
    "api/src/features/orders/api/orders.controller.test.ts":
      'import "reflect-metadata"\nimport { Test } from "@nestjs/testing"\nimport request from "supertest"\nimport { describe, expect, it } from "vitest"\nimport { OrdersModule } from "../orders.module.js"\n\ndescribe("OrdersController", () => {\n  it("given an order, when posted, then it is placed", async () => {\n    const module = await Test.createTestingModule({ imports: [OrdersModule] }).compile()\n    const app = module.createNestApplication()\n    await app.init()\n    const response = await request(app.getHttpServer()).post("/orders").send({ id: "o1", cents: 5 })\n    expect(response.status).toBe(201)\n    expect(response.body).toEqual({ id: "o1" })\n    await app.close()\n  })\n})\n',
  }

  test("the workspace installs, builds and tests; the architecture rules and the gates read what it wrote", async () => {
    const at = temp("sdd-node-npm-")
    git(at, "init", "-q")
    await initProject(at, "node", "Shop", "", false, "example/model-1")
    const project = await loadConfig(at)
    write(at, SOURCES)
    cpSync(path.join(at, "_reference", "stack", "api-dependency-cruiser.cjs"), path.join(at, "api", ".dependency-cruiser.cjs"))
    const ok = (command: string) => {
      const done = Bun.spawnSync(["sh", "-c", command], { cwd: at })
      return done.exitCode === 0 ? "" : `${done.stdout.toString()}${done.stderr.toString()}`.slice(-3000)
    }
    expect(ok("npm install --no-audit --no-fund")).toBe("")
    const shape = project as unknown as { gates: { commands: { compile: string; tests: string; arch: string }; reporter: unknown }; catalog: { npm: Record<string, unknown> } }
    const commands = shape.gates.commands
    expect(npmCheck(JSON.parse(readFileSync(path.join(at, "package.json"), "utf8")), JSON.parse(readFileSync(path.join(at, "package-lock.json"), "utf8")), shape.catalog.npm)).toEqual([])
    expect(ok(commands.compile)).toBe("")
    expect(ok(commands.tests.replace("{tests}", "src/features/orders/"))).toBe("")
    expect(make(shape.gates.reporter).counts(at, "")).toEqual({ tests: 1, failures: 0, errors: 0, skipped: 0 })
    expect(ok("npm run -s -w api test -- --coverage")).toBe("")
    expect([...parseLcov(path.join(at, "api", "coverage", "lcov.info")).keys()]).toContain("src/features/orders/application/place-order.ts")
    expect(ok("npm run -s -w api arch")).toBe("")
    write(at, { "api/src/features/orders/domain/leak.ts": 'import { PlaceOrder } from "../application/place-order.js"\n\nexport const leak = (useCase: PlaceOrder) => useCase\n' })
    expect(ok("npm run -s -w api arch")).toContain("domain-is-pure: src/features/orders/domain/leak.ts → src/features/orders/application/place-order.ts")
  }, 900_000)
})
