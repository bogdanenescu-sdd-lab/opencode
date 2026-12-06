// Fails when this commit changes an upstream OpenCode file that .gitlab/upstream-changes.txt doesn't list. Upstream's
// files are those in the last upstream commit this one includes (its merge-base with upstream's dev branch); a file
// upstream doesn't have is this fork's own and is always allowed. Usage: bun .gitlab/ci/upstream-guard.ts <upstream ref>

const upstream = process.argv[2] ?? "refs/remotes/upstream/dev"
const base = git("merge-base", "HEAD", upstream).trim()
const allowed = new Set(
  (await Bun.file(".gitlab/upstream-changes.txt").text())
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#")),
)

// "A" lines are files upstream doesn't have. --no-renames reports a moved upstream file as deleted, so it counts too.
const changed = git("diff", "--name-status", "--no-renames", "-z", base, "HEAD")
  .split("\0")
  .filter(Boolean)
  .reduce<{ status: string; path: string }[]>(
    (pairs, item, index, items) => (index % 2 === 0 ? [...pairs, { status: item, path: items[index + 1] ?? "" }] : pairs),
    [],
  )
  .filter((change) => change.status !== "A")

const blocked = changed.filter((change) => !allowed.has(change.path))
const unused = [...allowed].filter((path) => !changed.some((change) => change.path === path))

console.log(`upstream base ${base.slice(0, 10)}: ${changed.length} upstream files changed, ${allowed.size} allowed`)
for (const change of blocked) console.log(`BLOCKED  ${change.status} ${change.path}`)
// A listed file this fork no longer changes is harmless; remove it from the list when convenient.
for (const path of unused) console.log(`unused   ${path}`)
if (blocked.length > 0)
  console.log(
    "Put new work in files upstream doesn't have (for example packages/plugins/sdd-*). If an upstream file really " +
      "must change, add it to .gitlab/upstream-changes.txt and explain why in the merge request.",
  )
process.exit(blocked.length > 0 ? 1 : 0)

function git(...args: string[]) {
  const result = Bun.spawnSync(["git", ...args])
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString().trim()}`)
  return result.stdout.toString()
}
