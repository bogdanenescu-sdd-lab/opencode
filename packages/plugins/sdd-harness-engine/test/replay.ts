// Rebuilding a recorded sample's project folder, and comparing results, for the replay tests of samples recorded from
// gen-harness 1.14.2 (gates.test.ts, catalog.test.ts).

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { gunzipSync } from "node:zlib"

/** Writes a sample's project folder into a fresh directory (a clone of its recorded history, when it has one). */
export function materialize(
  files: Record<string, string | null | { gzip_base64: string }>,
  history?: string,
  isRepository = false,
  indexed: string[] = [],
) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sdd-gate-")))
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root })
  if (history) {
    // The same commits as gen-harness's test had, so a checkpoint names the same commit; the recorded files go on top.
    const bundle = path.join(root, "..", `${path.basename(root)}.bundle`)
    writeFileSync(bundle, gunzipSync(Buffer.from(history, "base64")))
    rmSync(root, { recursive: true, force: true })
    Bun.spawnSync(["git", "clone", "-q", bundle, root])
    rmSync(bundle, { force: true })
    const recorded = new Set(Object.keys(files))
    for (const tracked of git("ls-files").stdout.toString().split("\n").filter(Boolean)) if (!recorded.has(tracked)) rmSync(path.join(root, tracked), { force: true })
  }
  for (const [file, value] of Object.entries(files)) {
    // A worktree's .git file points at a repository that is not part of the sample.
    if (file === ".git") continue
    const content = value && typeof value === "object" ? gunzipSync(Buffer.from(value.gzip_base64, "base64")).toString() : value
    // An entry ending in "/" is a folder that was empty, or held only its own .git.
    if (content === null) {
      mkdirSync(path.join(root, file), { recursive: true })
      continue
    }
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), content)
  }
  // The files that were in git's index: a staged new file is part of a diff against the checkpoint.
  if (history && indexed.length > 0) git("add", "--", ...indexed.filter((file) => file in files))
  // A project that was a git repository without a recorded history (code under test may call git) gets one commit.
  if (isRepository && !history) {
    git("init", "-q")
    git("add", "-A")
    git("commit", "-q", "-m", "baseline")
  }
  return root
}

/**
 * The replay's own folder becomes <root>, as the recorder wrote gen-harness's. Python's unittest output differs
 * between versions in ways no gate decides on: durations, 3.11's ^^^ markers under a traceback, and its
 * `(module.Class.test)` names (3.9: `(module.Class)`).
 */
export function normal(value: unknown, root: string) {
  const text = JSON.stringify(value)
    // A parser's own error message differs between Python and Bun (sdd-harness/differences.md): only the check's text counts.
    .replace(/(not valid JSON|not parseable|not well-formed XML|not valid YAML) \((?:[^()]|\([^()]*\))*\)/g, "$1 (<parser message>)")
    .replaceAll(root, "<root>")
    .replace(/(?:\/private)?\/var\/folders\/[A-Za-z0-9_+-]+\/[A-Za-z0-9_+-]+\/T\/[^\s"'/:,)\]\\]*|(?:\/private)?\/tmp\/[^\s"'/:,)\]\\]+/g, "<tmp>")
    .replace(/in \d+\.\d+s/g, "in <seconds>s")
    .replace(/\\n\s*[~^]+(?=\\n)/g, "")
    .replace(/((?:FAIL|ERROR): (\w+) \([\w.]+?)\.\2\)/g, "$1)")
  return JSON.parse(text)
}

