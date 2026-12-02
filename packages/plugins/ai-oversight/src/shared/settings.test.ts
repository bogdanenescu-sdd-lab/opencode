import { describe, expect, test } from "bun:test"
import { defaultHighImpact, defaultText, defaultTitle, parseSettings, settingsPath } from "./settings.js"

const env = { HOME: "/home/ana" }
const parse = (text: string) => parseSettings("/etc/opencode/ai-oversight.jsonc", text, env)

describe("parseSettings", () => {
  test("an empty notice gets the default wording, required, and the record goes in OpenCode's data folder", () => {
    expect(parse('{ "notice": {} }')).toEqual({
      status: "on",
      path: "/etc/opencode/ai-oversight.jsonc",
      settings: {
        directory: "/home/ana/.local/share/opencode/ai-oversight",
        notice: { title: defaultTitle, text: defaultText, required: true },
      },
    })
  })

  test("takes the administrator's wording, link, version, folder and comments", () => {
    const result = parse(`{
      // Shown to everyone.
      "notice": { "title": "AI at Acme", "text": "Read the policy.", "policyUrl": "https://acme.example/ai", "version": "v2", "required": false },
      "directory": "/var/log/opencode/ai",
    }`)
    expect(result).toMatchObject({
      status: "on",
      settings: {
        directory: "/var/log/opencode/ai",
        notice: {
          title: "AI at Acme",
          text: "Read the policy.",
          policyUrl: "https://acme.example/ai",
          version: "v2",
          required: false,
        },
      },
    })
  })

  test("no notice section means no notice", () => {
    expect(parse("{}")).toMatchObject({ status: "on", settings: { directory: expect.any(String) } })
    expect(parse("{}")).not.toHaveProperty("settings.notice")
  })

  test("commits are marked only when asked, with AI-Assisted unless another trailer name is given", () => {
    expect(parse('{ "notice": {} }')).not.toHaveProperty("settings.commitTrailer")
    expect(parse('{ "commitTrailer": {} }')).toMatchObject({ settings: { commitTrailer: { key: "AI-Assisted" } } })
    expect(parse('{ "commitTrailer": { "key": "Assisted-by" } }')).toMatchObject({
      settings: { commitTrailer: { key: "Assisted-by" } },
    })
    expect(parse('{ "commitTrailer": { "key": "AI Assisted:" } }')).toMatchObject({ status: "invalid" })
  })

  test("high-impact actions are overseen only when asked, with the default commands unless rules are given", () => {
    expect(parse("{}")).not.toHaveProperty("settings.highImpact")
    expect(parse('{ "highImpact": {} }')).toMatchObject({ settings: { highImpact: { rules: defaultHighImpact } } })
    expect(parse('{ "highImpact": { "rules": [{ "action": "shell", "resource": "make deploy*" }] } }')).toMatchObject({
      settings: { highImpact: { rules: [{ action: "shell", resource: "make deploy*" }] } },
    })
    expect(parse('{ "highImpact": { "rules": [{ "action": "shell" }] } }')).toMatchObject({ status: "invalid" })
  })

  test("a file that can't be read as settings is reported, not guessed at", () => {
    expect(parse("{ notice")).toMatchObject({ status: "invalid" })
    expect(parse('{ "notice": { "txt": "typo" } }')).toMatchObject({ status: "invalid" })
    expect(parse('{ "notice": { "text": "" } }')).toMatchObject({ status: "invalid" })
  })
})

describe("settingsPath", () => {
  test("sits beside OpenCode's system configuration, unless named in the environment", () => {
    expect(settingsPath({}, "darwin")).toBe("/Library/Application Support/opencode/ai-oversight.jsonc")
    expect(settingsPath({}, "linux")).toBe("/etc/opencode/ai-oversight.jsonc")
    expect(settingsPath({ ProgramData: "D:\\Data" }, "win32")).toBe("D:\\Data\\opencode\\ai-oversight.jsonc")
    expect(settingsPath({ OPENCODE_AI_OVERSIGHT: "/tmp/trial.jsonc" }, "linux")).toBe("/tmp/trial.jsonc")
  })
})
