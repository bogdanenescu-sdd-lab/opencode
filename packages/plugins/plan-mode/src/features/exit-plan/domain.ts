export const approve = "Approve plan"
export const keepPlanning = "Keep planning"

export function approvalQuestion(plan: string) {
  return {
    questions: [
      {
        header: "Plan approval",
        question: `Approve this plan and leave Plan mode?\n\n${plan}`,
        options: [
          { label: approve, description: "Leave Plan mode and start implementing the plan" },
          { label: keepPlanning, description: "Stay in Plan mode and refine the plan" },
        ],
      },
    ],
  }
}

export type Decision = { readonly approved: true } | { readonly approved: false; readonly feedback?: string }

/** Anything other than the two options is the user's own typed answer, which counts as feedback on the plan. */
export function decide(answer: ReadonlyArray<string>): Decision {
  if (answer.includes(approve)) return { approved: true }
  const feedback = answer.filter((value) => value !== keepPlanning).join("\n")
  return feedback === "" ? { approved: false } : { approved: false, feedback }
}

export function rejected(feedback: string | undefined) {
  const base = "The user did not approve the plan, so you are still in Plan mode."
  if (feedback === undefined) return `${base} Ask what they want changed, then call exit_plan again.`
  return `${base} Their feedback:\n${feedback}\n\nRevise the plan, then call exit_plan again.`
}

export function approved(agent: string) {
  return `The user approved the plan. You are now the ${agent} agent and can implement it.`
}
