// `/skill doctor`: one report on every skill: what isn't applied, what is wrong with it, whether the model is
// offered it, whether it has a command, and what it costs in the prompt.
import type { SkillSpec } from "../catalog/domain.js"
import { unappliedFields } from "../catalog/domain.js"
import { budgetListing, type BudgetOptions } from "../listing/domain.js"

export interface DoctorInput {
  readonly skills: ReadonlyArray<SkillSpec>
  /** Fields this plugin applies. */
  readonly applied: ReadonlySet<string>
  readonly budget: BudgetOptions
  readonly uses: (id: string) => number
  /** IDs that got no `/id` command because another command has the name. */
  readonly noCommand: ReadonlySet<string>
  /** IDs whose company-managed skill replaces the one OpenCode loaded. */
  readonly managed: ReadonlySet<string>
  /** Tool rules a skill has that the plugin can't map to OpenCode actions. */
  readonly unknownRules: (skill: SkillSpec) => ReadonlyArray<string>
  /** Hook events a skill has that the plugin doesn't run. */
  readonly unsupportedHooks?: (skill: SkillSpec) => ReadonlyArray<string>
}

/** About four characters a token, which is close enough for a size estimate. */
const tokens = (chars: number) => Math.ceil(chars / 4)

/** One skill in the report: where it is, how it is offered and run, and what to look at. */
export interface DoctorRow {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly location: string
  readonly facts: ReadonlyArray<string>
  readonly notes: ReadonlyArray<string>
}

export interface Doctor {
  readonly total: number
  readonly offered: number
  readonly listedChars: number
  readonly listedTokens: number
  readonly budgetChars: number
  readonly rows: ReadonlyArray<DoctorRow>
  /** One line, for labels: "19 skills, 3 to look at, ~663 tokens listed". */
  readonly summary: string
}

/** The report as data, for the terminal UI's page and for the text below. */
export function doctor(input: DoctorInput): Doctor {
  const skills = input.skills.toSorted((a, b) => a.id.localeCompare(b.id))
  const offered = skills.filter((skill) => !skill.disableModelInvocation && skill.description !== undefined)
  const listed = budgetListing(
    offered.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description ?? "" })),
    { whenToUse: (id) => offered.find((skill) => skill.id === id)?.whenToUse, uses: input.uses, options: input.budget },
  )
  const listedChars = listed.reduce((sum, entry) => sum + entry.description.length, 0)
  const dropped = new Set(listed.filter((entry) => entry.description === "").map((entry) => entry.id))
  const rows = skills.map((skill): DoctorRow => {
    const notes = [
      ...unappliedFields(skill, input.applied).map((field) => `"${field}" is not applied`),
      ...skill.issues,
      ...input.unknownRules(skill).map((rule) => `tool rule "${rule}" names a tool the plugin doesn't know`),
      ...(skill.model !== undefined && skill.context !== "fork" ? ['"model" only applies with "context: fork"'] : []),
      ...(skill.description === undefined ? ["no description, so the model is never offered it"] : []),
      ...(input.noCommand.has(skill.id) ? [`no /${skill.id} command: another command has the name`] : []),
      ...(dropped.has(skill.id) ? ["its description is left out of the list to stay within budget"] : []),
      ...(input.unsupportedHooks?.(skill) ?? []).map((event) => `"${event}" hooks don't run in OpenCode`),
    ]
    const facts = [
      skill.disableModelInvocation ? "only by /command" : undefined,
      skill.paths.length > 0 ? `offered once a file matches ${skill.paths.join(", ")}` : undefined,
      skill.context === "fork" ? `runs as a subagent${skill.background === false ? ", waited for" : ""}` : undefined,
      input.managed.has(skill.id) ? "company-managed, replaces any other with this ID" : undefined,
      skill.effort === undefined ? undefined : `effort ${skill.effort}, on models with a "${skill.effort}" variant`,
      skill.hookRules.length === 0
        ? undefined
        : `hooks: ${[...new Set(skill.hookRules.map((rule) => rule.event))].join(", ")}`,
      `~${tokens((listed.find((entry) => entry.id === skill.id)?.description ?? "").length)} tokens listed, ~${tokens(skill.body.length)} when loaded`,
    ].filter((fact): fact is string => fact !== undefined)
    return {
      id: skill.id,
      name: skill.name,
      ...(skill.description === undefined ? {} : { description: skill.description }),
      location: location(skill.path),
      facts,
      notes,
    }
  })
  const problems = rows.filter((row) => row.notes.length > 0).length
  return {
    total: skills.length,
    offered: offered.length,
    listedChars,
    listedTokens: tokens(listedChars),
    budgetChars: input.budget.budgetChars,
    rows,
    summary: `${skills.length} skills, ${problems === 0 ? "no problems" : `${problems} to look at`}, ~${tokens(listedChars)} tokens listed`,
  }
}

/** The report as text, for the model and for clients without a page. */
export function doctorReport(input: DoctorInput) {
  const report = doctor(input)
  const problems = report.rows.filter((row) => row.notes.length > 0)
  const text = [
    `Skills doctor: ${report.total} skills, ${report.offered} offered to the model. Their descriptions take ~${report.listedTokens} tokens (${report.listedChars} of ${report.budgetChars} characters).`,
    problems.length === 0 ? "No problems found." : `${problems.length} with something to look at:`,
    ...report.rows.flatMap((row) => [
      `- ${row.id} (${row.location}): ${row.facts.join("; ")}`,
      ...row.notes.map((note) => `  - ${note}`),
    ]),
  ].join("\n")
  return { summary: report.summary, text }
}

function location(path: string) {
  return path.startsWith("skill://") ? "built in or from a plugin" : path
}
