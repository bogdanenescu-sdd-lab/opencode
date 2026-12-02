import { describe, expect, test } from "bun:test"
import path from "path"

// Each EU compliance plugin carries its own copy of the contract, since each is installed on its own.
describe("the compliance status contract", () => {
  test("is the same in every plugin that reports to /compliance", async () => {
    const own = await Bun.file(path.join(import.meta.dir, "compliance.ts")).text()
    for (const plugin of ["eu-residency", "audit-trail", "data-protection", "langfuse"])
      expect(await Bun.file(path.join(import.meta.dir, "../../..", plugin, "src/shared/compliance.ts")).text()).toBe(
        own,
      )
  })
})
