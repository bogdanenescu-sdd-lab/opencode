// Fails the pipeline on high or critical SAST findings, unless an unexpired entry in .gitlab/security-exceptions.json
// accepts that rule in that file with a reason. Usage: bun .gitlab/ci/sast-gate.ts gl-sast-report.json

type Finding = {
  name?: string
  severity: string
  location: { file: string; start_line?: number }
  identifiers: { type: string; value: string }[]
}
type Exception = { rule: string; file: string; reason: string; expires: string }

const report: { vulnerabilities: Finding[] } = await Bun.file(process.argv[2] ?? "gl-sast-report.json").json()
const exceptions: Exception[] = (await Bun.file(".gitlab/security-exceptions.json").json()).sast
const today = new Date().toISOString().slice(0, 10)

const serious = report.vulnerabilities
  .filter((finding) => finding.severity === "High" || finding.severity === "Critical")
  .map((finding) => ({ ...finding, rule: finding.identifiers[0]?.value ?? "unknown" }))
const verdicts = serious.map((finding) => {
  const exception = exceptions.find((item) => item.rule === finding.rule && item.file === finding.location.file)
  if (!exception) return { finding, outcome: "BLOCKED " }
  if (exception.expires < today) return { finding, outcome: "EXPIRED " }
  return { finding, outcome: "accepted" }
})
for (const verdict of verdicts)
  console.log(
    `${verdict.outcome} ${verdict.finding.severity} ${verdict.finding.rule} ${verdict.finding.location.file}:${verdict.finding.location.start_line ?? "?"} ${verdict.finding.name ?? ""}`,
  )

const failed = verdicts.filter((verdict) => verdict.outcome !== "accepted").length
console.log(`${report.vulnerabilities.length} findings, ${serious.length} high or critical, ${failed} not accepted`)
process.exit(failed > 0 ? 1 : 0)
