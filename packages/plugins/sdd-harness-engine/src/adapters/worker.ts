// The worker agent: what a model may do in an attempt. The adapter writes it into a configuration file for each
// `opencode run` (OPENCODE_CONFIG), a layer of its own on top of the person's configuration, so the agent exists from
// the first moment of the run and the person's settings are kept. gen-harness limited Claude Code to Read, Edit,
// Write, Glob and Grep plus a profile's shell commands (`allowed_tools`); these are the same limits in OpenCode's
// permission rules, where the last rule that matches decides.

export const WORKER_AGENT = "harness-worker"

export interface Rule {
  readonly action: string
  readonly resource: string
  readonly effect: "allow" | "deny"
}

/** `shell`: the commands the agent may run, as OpenCode wildcards (`python3 -m unittest *`). */
export function workerRules(shell: readonly string[]): Rule[] {
  return [
    // Everything not allowed below: web access, subagents, questions (nobody answers in a run), skills, code mode.
    { action: "*", resource: "*", effect: "deny" },
    ...["read", "glob", "grep", "edit"].map((action) => ({ action, resource: "*", effect: "allow" as const })),
    // A project's own secrets; the sandbox's read_deny hides them from the build tools as well.
    ...["*.env", "*.env.*"].map((resource) => ({ action: "read", resource, effect: "deny" as const })),
    // OpenCode's worktree tool asks only for `edit` on the folder it removes: without these the model could remove
    // its own checkout ("." or "") or another one (an absolute path). Files outside the checkout are refused anyway.
    ...[".", "", "/*"].map((resource) => ({ action: "edit", resource, effect: "deny" as const })),
    ...shell.map((resource) => ({ action: "shell", resource, effect: "allow" as const })),
  ]
}

/** The configuration layer of one attempt. */
export function workerConfig(shell: readonly string[]) {
  return {
    agents: {
      [WORKER_AGENT]: {
        description: "An SDD harness attempt: builds one task in its checkout, judged afterwards by the gates",
        mode: "primary",
        hidden: true,
        permissions: workerRules(shell),
      },
    },
  }
}
