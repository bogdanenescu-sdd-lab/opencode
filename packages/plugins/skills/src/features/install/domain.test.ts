import { describe, expect, test } from "bun:test"
import { parseRequest, safeName, sourceKind } from "./domain.js"

describe("parseRequest", () => {
  test("reads each action", () => {
    expect(parseRequest("install https://github.com/acme/skills.git --user --skill deploy")).toEqual({
      action: "install",
      source: "https://github.com/acme/skills.git",
      scope: "user",
      only: "deploy",
    })
    expect(parseRequest("install ./vendor/skills")).toEqual({
      action: "install",
      source: "./vendor/skills",
      scope: "project",
    })
    expect(parseRequest("list")).toEqual({ action: "list" })
    expect(parseRequest("update deploy")).toEqual({ action: "update", name: "deploy" })
    expect(parseRequest("update")).toEqual({ action: "update" })
    expect(parseRequest("remove deploy --user")).toEqual({ action: "remove", name: "deploy", scope: "user" })
  })

  test("asks for what is missing, and explains unknown actions", () => {
    expect(parseRequest("")).toEqual({ action: "help" })
    expect(parseRequest("install")).toEqual({ action: "help", problem: "Say what to install." })
    expect(parseRequest("remove")).toEqual({ action: "help", problem: "Say which skill to remove." })
    expect(parseRequest("zap")).toEqual({ action: "help", problem: 'Unknown action "zap".' })
  })
})

describe("sourceKind", () => {
  test("tells folders, web indexes and repositories apart", () => {
    expect(sourceKind("./skills", true)).toBe("folder")
    expect(sourceKind("https://skills.example.com/team/index.json", false)).toBe("index")
    expect(sourceKind("https://skills.example.com/team/", false)).toBe("index")
    expect(sourceKind("https://github.com/acme/skills", false)).toBe("git")
    expect(sourceKind("https://github.com/acme/skills.git", false)).toBe("git")
    expect(sourceKind("git@github.com:acme/skills.git", false)).toBe("git")
  })
})

describe("safeName", () => {
  test("allows plain folder names only", () => {
    expect(["deploy", "code-review", "v2.lint"].every(safeName)).toBe(true)
    expect(["", ".hidden", "../x", "a/b", "a b"].some(safeName)).toBe(false)
  })
})
