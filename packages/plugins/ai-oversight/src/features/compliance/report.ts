import type { ComplianceStatus } from "../../shared/compliance.js"

/** The EU compliance plugins `/compliance` asks, by plugin ID, with the RPC each answers under. */
export const controls = [
  { plugin: "opencode.eu-residency", name: "EU residency" },
  { plugin: "opencode.data-protection", name: "Data protection" },
  { plugin: "opencode.audit-trail", name: "Audit trail" },
  { plugin: "opencode.ai-oversight", name: "AI oversight" },
  { plugin: "opencode.langfuse", name: "Langfuse tracing" },
] as const

/**
 * What OpenCode said about one control. A control that is not installed, failed to load or didn't answer is reported
 * as such, never as off: in a compliance record that difference matters.
 */
export type Availability =
  | { readonly kind: "answered"; readonly status: ComplianceStatus }
  | { readonly kind: "not installed" }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "no answer"; readonly error: string }

export interface ControlEntry {
  readonly plugin: string
  readonly name: string
  readonly availability: Availability
}

export interface ReportInput {
  /** ISO 8601. */
  readonly generated: string
  readonly opencode: { readonly version: string; readonly channel: string }
  /** The project the report was made in, or the server's default location. */
  readonly location: string
  readonly controls: readonly ControlEntry[]
  /** The models OpenCode offers here, after every plugin. */
  readonly models: readonly { readonly providerID: string; readonly id: string; readonly name: string }[]
  /** Whether this person acknowledged the current AI use notice; undefined when there is no notice. */
  readonly acknowledged?: boolean
}

const controller = "_To be completed by the controller._"

/** One line per control: its state, or why it is unknown. */
export function stateOf(entry: ControlEntry) {
  const availability = entry.availability
  if (availability.kind === "answered") {
    const status = availability.status
    return status.problem === undefined ? status.state : `${status.state}: ${status.problem}`
  }
  // OpenCode lists a plugin once it has loaded, so one still loading looks the same as one that isn't there.
  if (availability.kind === "not installed") return "not installed, or not loaded yet"
  if (availability.kind === "failed") return `failed to load: ${availability.error}`
  return `state unknown, it did not answer (it may still be loading): ${availability.error}`
}

/** The models offered, each with where the EU residency control says its provider processes. */
export function modelRows(input: ReportInput) {
  const residency = answered(input, "opencode.eu-residency")
  return input.models.map((model) => {
    const base = { model: `${model.providerID}/${model.id}`, name: model.name }
    if (residency === undefined || residency.state !== "on")
      return { ...base, location: "not checked: EU residency is not on", evidence: "", finding: false }
    const recipient = residency.recipients.find((item) => item.name === model.providerID)
    // A model from a user's own config is applied after every plugin, so the policy can't hide it.
    if (recipient === undefined)
      return { ...base, location: "provider not in the EU residency policy", evidence: "", finding: true }
    return { ...base, location: recipient.location, evidence: recipient.evidence ?? "", finding: false }
  })
}

/** Points a data protection impact assessment should weigh, from the controls' states. Inputs, not conclusions. */
export function riskInputs(input: ReportInput) {
  const items: string[] = []
  const state = (plugin: string) => answered(input, plugin)?.state
  for (const entry of input.controls)
    if (entry.availability.kind !== "answered")
      items.push(`${entry.name}: ${stateOf(entry)}. Its control can't be relied on until this is resolved.`)
  if (state("opencode.eu-residency") === "off")
    items.push("EU residency is off: models are not limited to providers approved for processing in the EU.")
  for (const row of modelRows(input).filter((item) => item.finding))
    items.push(`${row.model} is offered although its provider is not in the EU residency policy.`)
  if (state("opencode.data-protection") === "off")
    items.push(
      "Data protection is off: personal data in prompts, files and tool output reaches the model provider unmasked, tool output is not screened for injected instructions, and sessions are kept until deleted.",
    )
  if (state("opencode.audit-trail") === "off")
    items.push("The audit trail is off: there is no record of who used OpenCode for what.")
  // A part of a control that is on can still be off, such as session retention or the AI use notice.
  for (const entry of input.controls) {
    const status = entry.availability.kind === "answered" ? entry.availability.status : undefined
    if (status?.state === "on")
      for (const fact of status.facts)
        if (weak.some((value) => fact.value === value || fact.value.endsWith(`: ${value}`)))
          items.push(`${status.control}: ${fact.label}: ${fact.value}.`)
  }
  for (const recipient of answered(input, "opencode.eu-residency")?.recipients ?? [])
    if (recipient.location.startsWith("not checked") && recipient.evidence === undefined)
      items.push(`${recipient.name} is approved in the EU residency policy without recorded evidence.`)
  const profile = answered(input, "opencode.ai-oversight")?.facts.find((fact) =>
    fact.label.startsWith("System configuration"),
  )
  if (profile?.value === "none installed")
    items.push(
      "No system configuration is installed, so the EU profile's settings, which users can't override, are not in force.",
    )
  if (state("opencode.ai-oversight") === "off")
    items.push(
      "AI oversight is off: no AI use notice, no approval of high-impact actions, no marking of AI-assisted commits.",
    )
  for (const entry of input.controls) {
    const status = entry.availability.kind === "answered" ? entry.availability.status : undefined
    if (status?.problem !== undefined && status.state !== "off") items.push(`${status.control}: ${status.problem}`)
    for (const recipient of status?.recipients ?? [])
      if (recipient.location.includes("outside the EU"))
        items.push(`${recipient.name} stores data ${recipient.location}.`)
  }
  items.push(
    "opencode run --auto (and --yolo or --dangerously-skip-permissions) approves every permission request itself, high-impact actions included; keep these options out of unattended jobs.",
  )
  if (input.acknowledged === false)
    items.push("The person who made this report has not acknowledged the current AI use notice.")
  return items
}

/** Fact values that mean part of a control is off, or only watches. */
const weak = ["off", "not looked for", "found and logged, but sent unchanged", "not screened", "logged only"]

/** The evidence files, by name. Facts come from OpenCode as it runs; what only the controller knows is left to fill. */
export function evidenceFiles(input: ReportInput): Record<string, string> {
  return {
    "system-description.md": systemDescription(input),
    "record-of-processing.md": recordOfProcessing(input),
    "dpia-inputs.md": dpiaInputs(input),
    "controls.json": `${JSON.stringify(input, null, 2)}\n`,
  }
}

function header(title: string, input: ReportInput) {
  return [
    `# ${title}`,
    "",
    `Generated ${input.generated} by OpenCode ${input.opencode.version} (${input.opencode.channel}) for ${input.location}.`,
    "",
    "The facts below are read from OpenCode and its EU compliance plugins as they run. They describe the set-up; whether it meets the law is for the controller to assess.",
    "",
  ]
}

function systemDescription(input: ReportInput) {
  const rows = modelRows(input)
  return [
    ...header("OpenCode: system description", input),
    "## The system",
    "",
    "OpenCode is an AI coding agent. A person gives it a task; it sends the task, with the files and tool output it needs, to a large language model, and acts on the answer by reading and editing files and running commands, within the permissions it is given.",
    "",
    `- Intended purpose and users: ${controller}`,
    `- Owner of this deployment: ${controller}`,
    "",
    "## Controls",
    "",
    "| Control | State | Settings |",
    "| --- | --- | --- |",
    ...input.controls.map((entry) => {
      const status = entry.availability.kind === "answered" ? entry.availability.status : undefined
      const settings =
        status?.settings === undefined
          ? ""
          : `${status.settings.path}${status.settings.sha256 ? ` (SHA-256 ${status.settings.sha256})` : ""}`
      return `| ${entry.name} | ${cell(stateOf(entry))} | ${cell(settings)} |`
    }),
    "",
    ...input.controls.flatMap((entry) => {
      if (entry.availability.kind !== "answered" || entry.availability.status.facts.length === 0) return []
      return [
        `### ${entry.name}`,
        "",
        ...entry.availability.status.facts.map((fact) => `- ${fact.label}: ${fact.value}`),
        "",
      ]
    }),
    "## Models offered",
    "",
    rows.length === 0 ? "None." : "| Model | Name | Where it is processed | Evidence |",
    ...(rows.length === 0 ? [] : ["| --- | --- | --- | --- |"]),
    ...rows.map((row) => `| ${cell(row.model)} | ${cell(row.name)} | ${cell(row.location)} | ${cell(row.evidence)} |`),
    "",
    "## Technical and organisational measures",
    "",
    ...measures(input).map((item) => `- ${item}`),
    "",
  ].join("\n")
}

function recordOfProcessing(input: ReportInput) {
  const recipients = input.controls.flatMap((entry) =>
    entry.availability.kind === "answered" ? entry.availability.status.recipients : [],
  )
  const retention = input.controls.flatMap((entry) =>
    entry.availability.kind === "answered" ? entry.availability.status.retention : [],
  )
  return [
    ...header("Record of processing activities (GDPR Article 30): inputs from OpenCode", input),
    `- Controller, and its representative: ${controller}`,
    `- Data protection officer: ${controller}`,
    `- Purposes of the processing: ${controller}`,
    `- Lawful basis: ${controller}`,
    `- Categories of data subjects: ${controller} (typically the people using OpenCode, and anyone whose personal data is in the code, files or tool output it reads).`,
    "- Categories of personal data: what people type, and what the files and tool output OpenCode reads contain; the user name and computer name where a control records them.",
    "",
    "## Recipients",
    "",
    recipients.length === 0 ? "None reported." : "| Recipient | Data | Where | Evidence |",
    ...(recipients.length === 0 ? [] : ["| --- | --- | --- | --- |"]),
    ...recipients.map(
      (item) => `| ${cell(item.name)} | ${cell(item.data)} | ${cell(item.location)} | ${cell(item.evidence ?? "")} |`,
    ),
    "",
    `Transfers to third countries, and their safeguards: ${controller} Check the locations above.`,
    "",
    "## Retention",
    "",
    ...(retention.length === 0 ? ["None reported."] : retention.map((item) => `- ${item.what}: ${item.period}`)),
    "",
    "## Security measures",
    "",
    ...measures(input).map((item) => `- ${item}`),
    "",
  ].join("\n")
}

function dpiaInputs(input: ReportInput) {
  return [
    ...header("Data protection impact assessment: inputs from OpenCode", input),
    "These are inputs for an assessment, drawn from the controls' states. The assessment itself, its necessity and proportionality, and the decision are the controller's.",
    "",
    `- Description of the processing and its purposes: ${controller} See system-description.md.`,
    `- Necessity and proportionality: ${controller}`,
    `- Consultation of the data protection officer: ${controller}`,
    "",
    "## Points to weigh",
    "",
    ...riskInputs(input).map((item) => `- ${item}`),
    "",
    "## Measures in place",
    "",
    ...measures(input).map((item) => `- ${item}`),
    "",
  ].join("\n")
}

function measures(input: ReportInput) {
  const items = input.controls.flatMap((entry) =>
    entry.availability.kind === "answered" ? entry.availability.status.measures : [],
  )
  return items.length === 0 ? ["None reported."] : items
}

function answered(input: ReportInput, plugin: string) {
  const entry = input.controls.find((item) => item.plugin === plugin)
  return entry?.availability.kind === "answered" ? entry.availability.status : undefined
}

/** Text safe inside a Markdown table cell. */
function cell(text: string) {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ")
}
