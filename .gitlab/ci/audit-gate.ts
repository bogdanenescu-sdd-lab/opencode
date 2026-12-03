// Fails the pipeline on high or critical advisories in shipped (production) dependencies, unless an unexpired entry in
// .gitlab/security-exceptions.json accepts that advisory for that package with a reason. Usage:
//   bun audit --prod --json > bun-audit.json; bun .gitlab/ci/audit-gate.ts bun-audit.json

type Advisory = { url: string; title: string; severity: string; vulnerable_versions: string }
type Exception = { advisory: string; package: string; reason: string; expires: string }

const report: Record<string, Advisory[]> = await Bun.file(process.argv[2] ?? "bun-audit.json").json()
const exceptions: Exception[] = (await Bun.file(".gitlab/security-exceptions.json").json()).dependencies
const today = new Date().toISOString().slice(0, 10)

const serious = Object.entries(report).flatMap(([name, advisories]) =>
  advisories
    .filter((advisory) => advisory.severity === "high" || advisory.severity === "critical")
    // An advisory carries its own numeric id; exceptions name it by GHSA id, the last part of its URL.
    .map((advisory) => ({ ...advisory, name, id: advisory.url.split("/").at(-1) ?? advisory.url })),
)
const verdicts = serious.map((advisory) => {
  const exception = exceptions.find((item) => item.advisory === advisory.id && item.package === advisory.name)
  if (!exception) return { advisory, outcome: "blocked" as const }
  if (exception.expires < today) return { advisory, outcome: "expired" as const, exception }
  return { advisory, outcome: "accepted" as const, exception }
})

for (const verdict of verdicts) {
  const line = `${verdict.advisory.severity} ${verdict.advisory.name} ${verdict.advisory.id}: ${verdict.advisory.title}`
  if (verdict.outcome === "blocked") console.log(`BLOCKED  ${line}`)
  if (verdict.outcome === "expired") console.log(`EXPIRED  ${line} (exception ended ${verdict.exception.expires})`)
  if (verdict.outcome === "accepted") console.log(`accepted ${line} (until ${verdict.exception.expires})`)
}
const stale = exceptions.filter(
  (item) => !serious.some((advisory) => advisory.id === item.advisory && advisory.name === item.package),
)
for (const item of stale)
  console.log(`note: no longer found, remove the exception for ${item.package} ${item.advisory}`)

const failed = verdicts.filter((verdict) => verdict.outcome !== "accepted").length
console.log(`${serious.length} high or critical advisories, ${failed} not accepted`)
process.exit(failed > 0 ? 1 : 0)
