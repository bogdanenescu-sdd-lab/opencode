import { describe, expect, test } from "bun:test"
import { defaultHighImpact } from "../../shared/settings.js"
import { decide, matches } from "./domain.js"

const shell = (resource: string, effect: "allow" | "ask" | "deny" = "allow", messageID = "msg_01JX") => ({
  action: "shell",
  resources: [resource],
  messageID,
  effect,
})

describe("decide", () => {
  test("a high-impact command OpenCode would allow, even after Always, is asked every time", () => {
    expect(decide(shell("git push origin main"), defaultHighImpact)).toEqual({
      effect: "ask",
      message: "Your organisation requires a person to approve this each time: shell git push origin main",
    })
    expect(decide(shell("sudo rm -rf /opt/app", "ask"), defaultHighImpact)).toMatchObject({ effect: "ask" })
  })

  test("in an automation's code, where nobody can answer, it is refused", () => {
    expect(decide(shell("git push", "allow", "msg_aut_01JX_3"), defaultHighImpact)).toMatchObject({
      effect: "deny",
      message: expect.stringContaining("an automation runs without one"),
    })
  })

  test("giving it to an automation, which would run it later without a person, is refused", () => {
    expect(decide({ ...shell("git push origin HEAD:main"), forAutomation: true }, defaultHighImpact)).toEqual({
      effect: "deny",
      message:
        "Your organisation requires a person to approve shell git push origin HEAD:main each time, so an automation can't be given it",
    })
    const tool = { action: "ops_deploy", resources: ["*"], effect: "allow" as const, forAutomation: true }
    expect(decide(tool, [{ action: "ops_deploy", resource: "*" }])).toMatchObject({ effect: "deny" })
    expect(decide({ ...shell("git status"), forAutomation: true }, defaultHighImpact)).toBeUndefined()
  })

  test("only tightens: denied stays denied, and other requests are left alone", () => {
    expect(decide(shell("git push", "deny"), defaultHighImpact)).toBeUndefined()
    expect(decide(shell("git status"), defaultHighImpact)).toBeUndefined()
    expect(decide({ ...shell("git push"), action: "edit" }, defaultHighImpact)).toBeUndefined()
  })

  test("variables set before the command don't hide it", () => {
    expect(decide(shell("CI=1 GIT_SSH_COMMAND='ssh -i key' git push"), defaultHighImpact)).toMatchObject({
      effect: "ask",
    })
  })

  test("recursive deletes are caught in the spellings the default rules list, and only those", () => {
    for (const spelling of ["rm -rf x", "rm -Rf x", "rm -fr x", "rm -f -r x", "rm --recursive x"])
      expect(decide(shell(spelling), defaultHighImpact)).toMatchObject({ effect: "ask" })
    expect(decide(shell("rm -vrf x"), defaultHighImpact)).toBeUndefined()
    expect(decide(shell("rm -f old.log"), defaultHighImpact)).toBeUndefined()
  })

  test("one high-impact command in a list is enough", () => {
    const request = { ...shell(""), resources: ["npm test", "npm publish --access public"] }
    expect(decide(request, defaultHighImpact)).toMatchObject({
      effect: "ask",
      message: expect.stringContaining("npm publish --access public"),
    })
  })

  test("takes the administrator's rules instead of the defaults", () => {
    const rules = [{ action: "edit", resource: ".github/workflows/*" }]
    expect(decide({ ...shell(".github/workflows/ci.yml"), action: "edit" }, rules)).toMatchObject({
      effect: "ask",
    })
    expect(decide(shell("git push"), rules)).toBeUndefined()
  })
})

describe("matches", () => {
  test("follows OpenCode's permission patterns", () => {
    expect(matches("git push", "git push *")).toBe(true)
    expect(matches("git push --force origin main", "git push *")).toBe(true)
    expect(matches("git pushx", "git push *")).toBe(false)
    expect(matches("rm -rf build", "rm -r*")).toBe(true)
    expect(matches("rm -f build", "rm -r*")).toBe(false)
    expect(matches("terraform plan", "terraform apply *")).toBe(false)
  })

  test("a request for every resource is matched only by a rule for every resource", () => {
    expect(matches("*", "git push *")).toBe(false)
    expect(matches("*", "*")).toBe(true)
  })
})
