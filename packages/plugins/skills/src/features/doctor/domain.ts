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
}

/** About four characters a token, which is close enough for a size estimate. */
const tokens = (chars: number) => Math.ceil(chars / 4)

export function doctorReport(input: DoctorInput) {
  const skills = input.skills.toSorted((a, b) => a.id.localeCompare(b.id))
  const offered = skills.filter((skill) => !skill.disableModelInvocation && skill.description !== undefined)
  const listed = budgetListing(
    offered.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description ?? "" })),
    { whenToUse: (id) => offered.find((skill) => skill.id === id)?.whenToUse, uses: input.uses, options: input.budget },
  )
  const listedChars = listed.reduce((sum, entry) => sum + entry.description.length, 0)
  const dropped = new Set(listed.filter((entry) => entry.description === "").map((entry) => entry.id))
  const rows = skills.map((skill) => {
    const notes = [
      ...unappliedFields(skill, input.applied).map((field) => `"${field}" is not applied`),
      ...skill.issues,
      ...input.unknownRules(skill).map((rule) => `tool rule "${rule}" names a tool the plugin doesn't know`),
      ...(skill.model !== undefined && skill.context !== "fork" ? ['"model" only applies with "context: fork"'] : []),
      ...(skill.description === undefined ? ["no description, so the model is never offered it"] : []),
      ...(input.noCommand.has(skill.id) ? [`no /${skill.id} command: another command has the name`] : []),
      ...(dropped.has(skill.id) ? ["its description is left out of the list to stay within budget"] : []),
    ]
    const facts = [
      skill.disableModelInvocation ? "only by /command" : undefined,
      skill.paths.length > 0 ? `offered once a file matches ${skill.paths.join(", ")}` : undefined,
      skill.context === "fork" ? `runs as a subagent${skill.background === false ? ", waited for" : ""}` : undefined,
      input.managed.has(skill.id) ? "company-managed, replaces any other with this ID" : undefined,
      `~${tokens((listed.find((entry) => entry.id === skill.id)?.description ?? "").length)} tokens listed, ~${tokens(skill.body.length)} when loaded`,
    ].filter((fact): fact is string => fact !== undefined)
    return { skill, notes, facts }
  })
  const problems = rows.filter((row) => row.notes.length > 0)
  const text = [
    `Skills doctor: ${skills.length} skills, ${offered.length} offered to the model. Their descriptions take ~${tokens(listedChars)} tokens (${listedChars} of ${input.budget.budgetChars} characters).`,
    problems.length === 0 ? "No problems found." : `${problems.length} with something to look at:`,
    ...rows.flatMap((row) => [
      `- ${row.skill.id} (${location(row.skill.path)}): ${row.facts.join("; ")}`,
      ...row.notes.map((note) => `  - ${note}`),
    ]),
  ].join("\n")
  const summary = `${skills.length} skills, ${problems.length === 0 ? "no problems" : `${problems.length} to look at`}, ~${tokens(listedChars)} tokens listed`
  return { summary, text }
}

function location(path: string) {
  return path.startsWith("skill://") ? "built in or from a plugin" : path
}
