import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { skillMarker } from "./domain.js"
import { createSkillMemory, type MemoryStore } from "./use-case.js"

const options = { maxCharsPerSkill: 1_000, maxCharsTotal: 10_000 }
const limits = { maxSessions: 3, maxAgeMs: 1_000 }
const text = (name: string) => `${skillMarker(name)}\nDo ${name}.\n</skill_content>`
const day = (memory: ReturnType<typeof createSkillMemory>) => ({
  remember: (sessionID: string, name: string) =>
    Effect.runPromise(memory.remember(sessionID, { id: name.toLowerCase(), name, text: text(name) })),
  reminder: (sessionID: string, conversation = "") => Effect.runPromise(memory.reminder(sessionID, () => conversation)),
})

/** A store in memory, standing in for the plugin's storage, which outlives each memory made over it. */
function storage(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial))
  const store: MemoryStore = {
    load: (key) => Effect.sync(() => values.get(key)),
    save: (key, value) => Effect.sync(() => void values.set(key, value)),
    remove: (key) => Effect.sync(() => void values.delete(key)),
  }
  return { values, store }
}

describe("createSkillMemory", () => {
  test("has nothing to add for a session that used no skill, without reading its conversation", async () => {
    const memory = createSkillMemory(options, storage().store, limits)
    const result = await Effect.runPromise(
      memory.reminder("ses_1", () => {
        throw new Error("should not be read")
      }),
    )
    expect(result).toBeUndefined()
  })

  test("adds a skill once the conversation no longer holds it", async () => {
    const memory = day(createSkillMemory(options, storage().store, limits))
    await memory.remember("ses_1", "Debug")
    expect(await memory.reminder("ses_1", `user: /debug\n${text("Debug")}`)).toBeUndefined()
    expect(await memory.reminder("ses_1", "summary: the user was debugging")).toContain("Do Debug.")
    expect(await memory.reminder("ses_2")).toBeUndefined()
  })

  test("remembers across a restart, from storage", async () => {
    const shared = storage()
    await day(createSkillMemory(options, shared.store, limits)).remember("ses_1", "Debug")
    const restarted = day(createSkillMemory(options, shared.store, limits))
    expect(await restarted.reminder("ses_1", "summary")).toContain("Do Debug.")
  })

  test("keeps only as much of a skill as could be attached again", async () => {
    const shared = storage()
    const memory = createSkillMemory({ maxCharsPerSkill: 20, maxCharsTotal: 100 }, shared.store, limits)
    await Effect.runPromise(memory.remember("ses_1", { id: "big", name: "Big", text: "x".repeat(500) }))
    const stored = shared.values.get("memory:ses_1") as Array<{ text: string }>
    expect(stored[0].text.length).toBe(20)
  })

  test("forgets the least recently used sessions beyond the limit, and sessions too old", async () => {
    let clock = 0
    const shared = storage()
    const memory = day(createSkillMemory(options, shared.store, limits, () => clock))
    for (const id of ["ses_1", "ses_2", "ses_3", "ses_4"]) {
      clock += 10
      await memory.remember(id, "Debug")
    }
    expect(shared.values.has("memory:ses_1")).toBe(false)
    expect(Object.keys(shared.values.get("memory:index") as object).toSorted()).toEqual(["ses_2", "ses_3", "ses_4"])
    clock += 2_000
    await memory.remember("ses_5", "Debug")
    expect([...shared.values.keys()].toSorted()).toEqual(["memory:index", "memory:ses_5"])
  })

  test("stored values that can't be read count as empty", async () => {
    const shared = storage({ "memory:ses_1": "garbage", "memory:index": 42 })
    const memory = day(createSkillMemory(options, shared.store, limits))
    expect(await memory.reminder("ses_1", "summary")).toBeUndefined()
    await memory.remember("ses_1", "Debug")
    expect(await memory.reminder("ses_1", "summary")).toContain("Do Debug.")
  })

  test("a skill used again replaces its earlier text", async () => {
    const memory = createSkillMemory(options, storage().store, limits)
    await Effect.runPromise(memory.remember("ses_1", { id: "fix", name: "Fix", text: `${skillMarker("Fix")}\nFix 1.` }))
    await Effect.runPromise(memory.remember("ses_1", { id: "fix", name: "Fix", text: `${skillMarker("Fix")}\nFix 2.` }))
    const reminder = (await Effect.runPromise(memory.reminder("ses_1", () => ""))) ?? ""
    expect(reminder).toContain("Fix 2.")
    expect(reminder).not.toContain("Fix 1.")
  })
})
