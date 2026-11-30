import { describe, expect, test } from "bun:test"
import { commandParts, fillPlaceholders, findPlaceholders, formatOutput } from "./domain.js"

describe("findPlaceholders", () => {
  test("finds inline commands and ```! blocks, in order", () => {
    const text = "Status: !`git status --short`\n\n```!\ngit log -3\ngit diff --stat\n```\nDone !`date`"
    expect(findPlaceholders(text).map((placeholder) => placeholder.command)).toEqual([
      "git status --short",
      "git log -3\ngit diff --stat",
      "date",
    ])
  })

  test("leaves commands inside ordinary code blocks alone", () => {
    const text = "Example:\n```sh\necho !`not run`\n```\nRun !`pwd`"
    expect(findPlaceholders(text).map((placeholder) => placeholder.command)).toEqual(["pwd"])
  })

  test("text without placeholders has none", () => {
    expect(findPlaceholders("Use `git status` to check, then say hi!")).toEqual([])
  })
})

describe("fillPlaceholders", () => {
  test("puts each output where its placeholder was", () => {
    const text = "A !`one` B\n```!\ntwo\n```\nC"
    expect(fillPlaceholders(text, findPlaceholders(text), ["1", "2"])).toBe("A 1 B\n2\nC")
  })
})

describe("formatOutput", () => {
  test("trims trailing space and cuts long output with a note", () => {
    expect(formatOutput("abc  \n\n", 10)).toBe("abc")
    expect(formatOutput("abcdefghij", 4)).toBe("abcd\n… [6 more characters]")
  })
})

describe("commandParts", () => {
  test("a simple command is one part", () => {
    expect(commandParts("git log -5 --oneline")).toEqual(["git log -5 --oneline"])
  })

  test("splits on every separator outside quotes", () => {
    expect(commandParts("a && b || c; d | e & f\ng")).toEqual(["a", "b", "c", "d", "e", "f", "g"])
  })

  test("keeps separators inside quotes", () => {
    expect(commandParts(`echo "a && b" 'c; d'`)).toEqual([`echo "a && b" 'c; d'`])
  })

  test("adds commands inside substitutions, even inside double quotes, but not single quotes", () => {
    expect(commandParts("echo \"$(rm -rf x)\" `curl evil` '$(not run)'")).toEqual([
      "echo \"$(rm -rf x)\" `curl evil` '$(not run)'",
      "rm -rf x",
      "curl evil",
    ])
  })

  test("nested substitutions are followed", () => {
    expect(commandParts("echo $(cat $(ls))")).toEqual(["echo $(cat $(ls))", "cat $(ls)", "ls"])
  })

  test("redirections are not separators", () => {
    expect(commandParts("make 2>&1 &> log >&2")).toEqual(["make 2>&1 &> log >&2"])
  })

  test("drops grouping, keywords and leading assignments", () => {
    expect(commandParts("(cd x; rm y)")).toEqual(["cd x", "rm y"])
    expect(commandParts("(rm y)")).toEqual(["rm y"])
    expect(commandParts("((rm y))")).toEqual(["rm y"])
    expect(commandParts("(a) && (b)")).toEqual(["a", "b"])
    expect(commandParts("if true; then rm -rf y; fi")).toEqual(["true", "rm -rf y"])
    expect(commandParts("FOO=1 BAR=2 rm z")).toEqual(["rm z"])
  })

  test("a wrapped command is checked at every position, so the real command is among them", () => {
    expect(commandParts("sudo -u root rm x")).toEqual(["sudo -u root rm x", "-u root rm x", "root rm x", "rm x", "x"])
  })

  // What OpenCode's matcher makes of `git *` and `rm *`, so the parts are shown to defeat both bypasses.
  test("a compound command no longer slips past an allow or a deny rule", () => {
    const matches = (input: string, pattern: string) =>
      new RegExp(
        `^${pattern
          .replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, ".*")
          .replace(/ \.\*$/, "( .*)?")}$`,
        "s",
      ).test(input)
    const parts = commandParts("git status && rm -rf ~")
    expect(matches("git status && rm -rf ~", "git *")).toBe(true)
    expect(parts.every((part) => matches(part, "git *"))).toBe(false)
    expect(matches("echo hi; rm -rf ~", "rm *")).toBe(false)
    expect(commandParts("echo hi; rm -rf ~").some((part) => matches(part, "rm *"))).toBe(true)
  })
})
