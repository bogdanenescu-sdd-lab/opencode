import { describe, expect, test } from "bun:test"
import { fillPlaceholders, findPlaceholders, formatOutput } from "./domain.js"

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
