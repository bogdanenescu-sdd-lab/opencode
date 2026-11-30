import { describe, expect, test } from "bun:test"
import { commandDescription, commandPrompt, expandArguments, replaceSkillBlock, splitArguments } from "./domain.js"

const context = (raw: string, names: ReadonlyArray<string> = []) => ({
  raw,
  names,
  skillDirectory: "/skills/fix",
  projectDirectory: "/repo",
  sessionID: "ses_1",
})

describe("expandArguments", () => {
  test("fills $ARGUMENTS with everything typed", () => {
    expect(expandArguments("Fix $ARGUMENTS now.", context("issue 42 quickly"))).toBe("Fix issue 42 quickly now.")
  })

  test("fills positions from 0, by $N and $ARGUMENTS[N], and missing ones are empty", () => {
    expect(expandArguments("[$0] [$ARGUMENTS[1]] [$2]", context("a 'b c'"))).toBe("[a] [b c] []")
  })

  test("fills named arguments by position", () => {
    expect(expandArguments("Issue $issue on $branch", context("42 dev", ["issue", "branch"]))).toBe("Issue 42 on dev")
  })

  test("fills the directory and session variables", () => {
    expect(
      expandArguments("${CLAUDE_SKILL_DIR}/run.sh ${PROJECT_DIR} ${SESSION_ID} ${CLAUDE_SESSION_ID}", context("")),
    ).toBe("/skills/fix/run.sh /repo ses_1 ses_1")
  })

  test("leaves shell variables, unknown variables and escaped dollars alone", () => {
    expect(expandArguments("echo $HOME ${UNKNOWN} costs \\$5 $ARGUMENTS", context("x"))).toBe(
      "echo $HOME ${UNKNOWN} costs $5 x",
    )
  })

  test("appends the arguments when the skill has no placeholder for them", () => {
    expect(expandArguments("Review the code.\n", context("src/app.ts"))).toBe(
      "Review the code.\n\nARGUMENTS: src/app.ts\n",
    )
  })

  test("adds nothing when no arguments were typed", () => {
    expect(expandArguments("Review the code.\n", context("  "))).toBe("Review the code.\n")
  })

  test("a name that only starts like a named argument is left alone", () => {
    expect(expandArguments("$issues $issue", context("7", ["issue"]))).toBe("$issues 7")
  })
})

describe("splitArguments", () => {
  test("splits like a shell", () => {
    expect(splitArguments(`one "two three" 'four "five"' six\\ seven ""`)).toEqual([
      "one",
      "two three",
      'four "five"',
      "six seven",
      "",
    ])
  })
})

describe("commandPrompt", () => {
  test("shows what was typed, then the skill's instructions", () => {
    expect(commandPrompt({ id: "fix", name: "Fix", raw: " 42 ", body: "Fix 42.\n", directory: "/skills/fix" })).toBe(
      [
        "/fix 42",
        "",
        '<skill_content name="Fix">',
        "# Skill: Fix",
        "",
        "Fix 42.",
        "",
        "Base directory for this skill: /skills/fix",
        "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
        "</skill_content>",
      ].join("\n"),
    )
  })
})

describe("commandDescription", () => {
  test("puts the argument hint before the description", () => {
    expect(commandDescription({ argumentHint: "[issue]", description: "Fixes an issue." })).toBe(
      "[issue] Fixes an issue.",
    )
    expect(commandDescription({})).toBeUndefined()
  })
})

describe("replaceSkillBlock", () => {
  const ours = '<skill_content name="fix">\nFix 42.\n</skill_content>'

  test("puts the filled-in block where OpenCode put the raw one, keeping what was typed", () => {
    const opencode = '<skill_content name="fix">\nFix $0.\n<skill_files>\n</skill_files>\n</skill_content>/fix 42'
    expect(replaceSkillBlock(opencode, "fix", ours)).toBe(`${ours}/fix 42`)
  })

  test("puts it first when OpenCode's block isn't there", () => {
    expect(replaceSkillBlock("/fix 42", "fix", ours)).toBe(`${ours}\n\n/fix 42`)
  })
})
