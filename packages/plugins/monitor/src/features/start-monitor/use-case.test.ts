import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Tool } from "@opencode/plugin/effect"
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Deferred, Effect, Exit, Fiber, Scope } from "effect"
import { monitorRegistry } from "../../shared/registry.js"
import { fileOutputSource } from "./adapters.js"
import type { Notifier } from "./ports.js"
import { startMonitor, type MonitorPorts, type MonitorRequest } from "./use-case.js"

// The output file is real; the session and the shell-exit events are the plugin's ports to OpenCode, which only exist
// inside a running OpenCode host.
const sessionID = "ses_monitor" as Tool.Context["sessionID"]
const state = { directory: "", scope: undefined as Scope.Closeable | undefined }

beforeEach(async () => {
  state.directory = await mkdtemp(path.join(tmpdir(), "monitor-run-"))
  state.scope = await Effect.runPromise(Scope.make())
})
afterEach(async () => {
  if (state.scope) await Effect.runPromise(Scope.close(state.scope, Exit.void))
  await rm(state.directory, { recursive: true, force: true })
})

async function setup() {
  const file = path.join(state.directory, "out.log")
  await writeFile(file, "")
  const exited = await Effect.runPromise(Deferred.make<void>())
  const messages: { text: string; resume: boolean }[] = []
  const notifier: Notifier = {
    notify: (_sessionID, text, options) => Effect.sync(() => messages.push({ text, resume: options.resume })),
  }
  const registry = monitorRegistry()
  const ports: MonitorPorts = {
    source: fileOutputSource,
    notifier,
    exits: { wait: () => Deferred.await(exited) },
    registry,
    scope: state.scope!,
    newID: () => "mon_test",
    interval: "10 millis",
  }
  const start = (request: Partial<MonitorRequest> = {}) =>
    Effect.runPromise(
      startMonitor(ports, { sessionID, shellID: "sh_1", outputPath: file, pattern: "error", ...request }),
    )
  const finished = () => {
    const running = registry.get("mon_test")
    return running ? Effect.runPromise(Fiber.await(running.fiber)) : Promise.resolve()
  }
  return { file, exited, messages, registry, start, finished }
}

async function until(condition: () => boolean) {
  const deadline = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition not met within 5s")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe("startMonitor", () => {
  test("rejects an invalid pattern without starting", async () => {
    const fixture = await setup()
    await expect(fixture.start({ pattern: "(" })).rejects.toThrow("Invalid pattern")
    expect(fixture.registry.get("mon_test")).toBeUndefined()
  })

  test("reports lines printed before it started and stops on until", async () => {
    const fixture = await setup()
    await appendFile(fixture.file, "error: early\nnoise\n")
    await fixture.start({ until: "ready" })
    await until(() => fixture.messages.length === 1)
    await appendFile(fixture.file, "ready\nerror: after\n")
    await fixture.finished()
    expect(fixture.messages.map((message) => message.resume)).toEqual([true, true])
    expect(fixture.messages[0].text).toContain("error: early")
    expect(fixture.messages[1].text).toContain("ready")
    expect(fixture.messages[1].text).not.toContain("error: after")
    expect(fixture.messages[1].text).toContain("until pattern matched")
    expect(fixture.registry.get("mon_test")).toBeUndefined()
  })

  test("reads the last lines once the command exits, then stops quietly", async () => {
    const fixture = await setup()
    await fixture.start()
    await appendFile(fixture.file, "error: last words")
    await Effect.runPromise(Deferred.succeed(fixture.exited, undefined))
    await fixture.finished()
    expect(fixture.messages).toHaveLength(1)
    expect(fixture.messages[0].text).toContain("error: last words")
    expect(fixture.messages[0].text).toContain("the command exited")
  })

  test("stops after maxEvents reports", async () => {
    const fixture = await setup()
    await fixture.start({ maxEvents: 2 })
    await appendFile(fixture.file, "error 1\n")
    await until(() => fixture.messages.length === 1)
    await appendFile(fixture.file, "error 2\n")
    await fixture.finished()
    expect(fixture.messages).toHaveLength(2)
    expect(fixture.messages[1].text).toContain("stopped after 2 events")
  })

  // The shortest allowed timeout is one second of real time, because the loop reads a real file.
  test("a timeout leaves a notice that does not wake the session", async () => {
    const fixture = await setup()
    await fixture.start({ timeoutSeconds: 1 })
    await fixture.finished()
    expect(fixture.messages).toEqual([{ text: expect.stringContaining("reached its timeout"), resume: false }])
  })
})
