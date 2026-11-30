import { describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import path from "node:path"
import { tuiCommands } from "./tui-commands.js"

// The terminal UI's source, next to this plugin in the repository. A copy of the plugin installed elsewhere has none,
// and then there is nothing to compare.
const tuiSource = path.resolve(import.meta.dir, "../../../../tui/src")

/**
 * Every name and alias the terminal UI gives its slash commands: `slash: { name: "x", aliases: ["y"] }` in the full
 * view, and `kind: "slash", name: "x"` in the mini view.
 */
async function tuiSlashNames() {
  const files = await Array.fromAsync(new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: tuiSource, absolute: true }))
  const texts = await Promise.all(files.map((file) => Bun.file(file).text()))
  return new Set(
    texts.flatMap((text) => [
      ...[...text.matchAll(/slash:\s*\{([^}]*)\}/g)].flatMap((match) => [
        ...[...match[1].matchAll(/name:\s*"([^"]+)"/g)].map((name) => name[1]),
        ...[...(/aliases:\s*\[([^\]]*)\]/.exec(match[1])?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((alias) => alias[1]),
      ]),
      ...[...text.matchAll(/kind:\s*"slash",\s*name:\s*"([^"]+)"/g)].map((match) => match[1]),
    ]),
  )
}

describe.skipIf(!existsSync(tuiSource))("tuiCommands", () => {
  test("has every slash command name and alias the terminal UI uses", async () => {
    const names = await tuiSlashNames()
    // Guards the scan itself: if it found nothing, the comparison below would pass for the wrong reason.
    expect(names.has("debug")).toBe(true)
    const missing = [...names].filter((name) => !tuiCommands.has(name)).toSorted()
    // A failure here means the terminal UI gained a command: add the names to tui-commands.ts.
    expect(missing).toEqual([])
  })
})
