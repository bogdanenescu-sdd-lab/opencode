/// <reference path="./markdown.d.ts" />

import codeReview from "./skills/code-review.md" with { type: "text" }
import debugIssue from "./skills/debug-issue.md" with { type: "text" }
import refactor from "./skills/refactor.md" with { type: "text" }
import securityReview from "./skills/security-review.md" with { type: "text" }
import simplify from "./skills/simplify.md" with { type: "text" }
import verify from "./skills/verify.md" with { type: "text" }
import writeTests from "./skills/write-tests.md" with { type: "text" }

export interface PackSkill {
  readonly id: string
  readonly name: string
  /** What the model reads to decide when to load the skill. */
  readonly description: string
  readonly content: string
}

/** The skills this pack adds. The model sees each description; the body loads only when the skill is used. */
export const packSkills: ReadonlyArray<PackSkill> = [
  {
    id: "code-review",
    name: "Code Review",
    description:
      "Review code changes for bugs, regressions, security problems and missing tests before they are merged. Use when the user asks to review a diff, commit, branch or pull request, or to check their changes.",
    content: codeReview,
  },
  {
    id: "security-review",
    name: "Security Review",
    description:
      "Find exploitable security vulnerabilities (injection, missing authorisation, leaked secrets, unsafe defaults) in code or a change, with the path from attacker input to the dangerous use. Use when the user asks for a security review or audit.",
    content: securityReview,
  },
  {
    id: "simplify",
    name: "Simplify",
    description:
      "Simplify recently changed code without changing its behaviour: reuse existing helpers, remove dead or duplicated code, flatten control flow. Use when the user asks to simplify, clean up or tidy changes.",
    content: simplify,
  },
  {
    // Not `debug`: the terminal UI has its own /debug.
    id: "debug-issue",
    name: "Debug Issue",
    description:
      "Find the root cause of a bug by reproducing it and testing one hypothesis at a time, then fix the cause and prove it with a test. Use when something fails, errors, crashes or behaves unexpectedly.",
    content: debugIssue,
  },
  {
    id: "write-tests",
    name: "Write Tests",
    description:
      "Write tests that follow the project's conventions and would catch a real regression, and check each one can fail. Use when the user asks to add, write or improve tests.",
    content: writeTests,
  },
  {
    id: "verify",
    name: "Verify",
    description:
      "Check that a change really works by running the project's checks and exercising the changed behaviour, and report results honestly. Use when finishing a task, before saying it is done, or when the user asks to verify or test a change.",
    content: verify,
  },
  {
    id: "refactor",
    name: "Refactor",
    description:
      "Restructure code without changing behaviour, in small steps that keep the build and tests passing. Use when the user asks to refactor, restructure, rename across files, extract or split code.",
    content: refactor,
  },
]
