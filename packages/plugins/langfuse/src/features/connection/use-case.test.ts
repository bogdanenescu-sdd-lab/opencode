import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { LangfuseError, type LangfuseApi } from "../../shared/langfuse-api.js"
import { statusStore } from "../../shared/status.js"
import { describe as describeStatus, shouldRetry, statusFromError } from "./domain.js"
import { checkConnection, monitorConnection } from "./use-case.js"

const failure = (kind: LangfuseError["kind"], status?: number) =>
  Effect.fail(
    new LangfuseError({ kind, message: `${kind} ${status ?? ""}`.trim(), ...(status === undefined ? {} : { status }) }),
  )
type ConnectionApi = Pick<LangfuseApi, "health" | "project">
const working: ConnectionApi = {
  health: Effect.succeed({ version: "4.88.0" }),
  project: Effect.succeed({ id: "p1", name: "OpenCode" }),
}

describe("checkConnection", () => {
  test("reports the version and project", async () => {
    expect(await Effect.runPromise(checkConnection(working))).toEqual({
      state: "connected",
      version: "4.88.0",
      projectId: "p1",
      projectName: "OpenCode",
    })
  })

  test("does not ask for the project when Langfuse is down", async () => {
    let asked = false
    const api: ConnectionApi = {
      health: failure("unreachable"),
      project: Effect.sync(() => (asked = true)).pipe(Effect.as({ id: "x", name: "x" })),
    }
    expect((await Effect.runPromise(checkConnection(api))).state).toBe("unreachable")
    expect(asked).toBe(false)
  })

  test("tells refused keys, an outage and a wrong address apart", async () => {
    const state = (api: ConnectionApi) => Effect.runPromise(checkConnection(api)).then((status) => status.state)
    expect(await state({ ...working, project: failure("unauthorized", 401) })).toBe("unauthorized")
    expect(await state({ ...working, health: failure("rejected", 503) })).toBe("unreachable")
    expect(await state({ ...working, health: failure("rejected", 404) })).toBe("unexpected")
    expect(await state({ ...working, health: failure("invalid-response") })).toBe("unexpected")
  })
})

describe("monitorConnection", () => {
  test("retries while Langfuse is unreachable, then stops once connected", async () => {
    const status = statusStore({ state: "connecting" })
    const seen: string[] = []
    let calls = 0
    const api: ConnectionApi = {
      health: Effect.suspend(() => {
        calls++
        seen.push(status.current().state)
        return calls < 3 ? failure("unreachable") : Effect.succeed({ version: "4.88.0" })
      }),
      project: working.project,
    }
    await Effect.runPromise(monitorConnection({ api, status, interval: "5 millis" }))
    expect(calls).toBe(3)
    expect(seen).toEqual(["connecting", "unreachable", "unreachable"])
    expect(status.current()).toMatchObject({ state: "connected", projectName: "OpenCode" })
  })

  test("stops at once on refused keys or a wrong address", async () => {
    for (const health of [failure("unauthorized", 401), failure("rejected", 404)]) {
      const status = statusStore({ state: "connecting" })
      let calls = 0
      const api: ConnectionApi = { health: Effect.suspend(() => (calls++, health)), project: working.project }
      await Effect.runPromise(monitorConnection({ api, status, interval: "5 millis" }))
      expect(calls).toBe(1)
    }
  })
})

describe("status text", () => {
  test("says what to do for each state", () => {
    expect(describeStatus({ state: "connected", version: "4.88.0", projectId: "p1", projectName: "OpenCode" })).toBe(
      'Connected to Langfuse 4.88.0, project "OpenCode" (p1)',
    )
    expect(describeStatus({ state: "unauthorized", message: "refused" })).toContain("LANGFUSE_PUBLIC_KEY")
    expect(describeStatus({ state: "unexpected", message: "odd" })).toContain("host and endpoints")
    expect(describeStatus({ state: "unreachable", message: "no answer" })).toContain("sent once it answers")
    expect(shouldRetry({ state: "unreachable", message: "x" })).toBe(true)
    expect(shouldRetry({ state: "unauthorized", message: "x" })).toBe(false)
    expect(statusFromError(new LangfuseError({ kind: "rejected", message: "x", status: 500 })).state).toBe(
      "unreachable",
    )
  })
})
