import type { Snapshot } from "../../shared/rpc.js"

export type Tone = "base" | "muted" | "ok" | "warning" | "error"
export interface Line {
  readonly text: string
  readonly tone: Tone
}

/**
 * The panel's lines for a project's status: the planning stages, the backlog's progress, the task being worked on
 * and its ladder step, the next task and what was spent. The cost figures are the `total` row of
 * `sdd-harness status --cost`, written the same way, so the two never disagree.
 */
export function panelLines(snapshot: Snapshot): Line[] {
  const counts = snapshot.tasks.counts
  const others = Object.entries(counts).filter(([status]) => status !== "DONE" && status !== "BLOCKED")
  const blocked = counts.BLOCKED ?? 0
  const cost = snapshot.cost
  return [
    ...snapshot.stages.map((stage) => stageLine(stage)),
    ...(snapshot.tasks.total === 0
      ? [{ text: "no tasks in the backlog yet", tone: "muted" as const }]
      : [
          { text: `${counts.DONE ?? 0} of ${snapshot.tasks.total} tasks done`, tone: "base" as const },
          ...(others.length === 0 ? [] : [{ text: others.map(([status, count]) => `${count} ${label(status)}`).join(" · "), tone: "muted" as const }]),
          ...(blocked === 0 ? [] : [{ text: `${blocked} blocked`, tone: "error" as const }]),
        ]),
    ...snapshot.running.flatMap((task) => [
      { text: `▶ ${task.id} ${task.title}`, tone: "ok" as const },
      { text: `  ${task.step || "first try"}, attempt ${task.attempt} of ${task.of}`, tone: "muted" as const },
      // RUNNING with no run holding the project: the run was stopped or crashed, and the task resumes on the next one.
      ...(snapshot.runner === null ? [{ text: "  stopped; resumes on the next run", tone: "warning" as const }] : []),
    ]),
    ...(snapshot.next === null ? [] : [{ text: `next: ${snapshot.next.id} ${snapshot.next.title}`, tone: "muted" as const }]),
    ...(cost === null
      ? []
      : [
          { text: `$${cost.cost_text} · ${cost.attempts} ${cost.attempts === 1 ? "attempt" : "attempts"}`, tone: "base" as const },
          {
            text: [
              `${cost.input_tokens} in`,
              `${cost.output_tokens} out`,
              ...(cost.cache_write_tokens > 0 ? [`${cost.cache_write_tokens} cache wr`] : []),
              ...(cost.cache_read_tokens > 0 ? [`${cost.cache_read_tokens} cache rd`] : []),
            ].join(" · "),
            tone: "muted" as const,
          },
        ]),
  ]
}

function stageLine(stage: Snapshot["stages"][number]): Line {
  if (stage.status === "DONE") return { text: `✓ ${stage.name}`, tone: "ok" }
  if (stage.status === "RUNNING") return { text: `▶ ${stage.name}, attempt ${stage.attempts + 1}`, tone: "ok" }
  if (stage.status === "BLOCKED") return { text: `✗ ${stage.name} blocked`, tone: "error" }
  return { text: `· ${stage.name}`, tone: "muted" }
}

/** How a task status reads in the panel. */
function label(status: string) {
  if (status === "PENDING") return "to do"
  if (status === "CI_PENDING") return "waiting for CI"
  return status.toLowerCase()
}
