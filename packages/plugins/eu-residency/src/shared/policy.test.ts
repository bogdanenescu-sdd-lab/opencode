import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { parsePolicy, policyPath, readPolicy } from "./policy.js"

const directory = await mkdtemp(path.join(os.tmpdir(), "eu-residency-"))
afterAll(() => rm(directory, { recursive: true, force: true }))

describe("parsePolicy", () => {
  test("reads a commented policy", () => {
    const text = `// Approved by the DPO on 2026-12-01
      {
        "providers": {
          "local": { "rule": "trusted" },
          "mistral": { "rule": "trusted", "evidence": "https://legal.example/dpa/mistral" }, // EU hosting
        },
      }`
    expect(parsePolicy("/etc/opencode/eu-residency.jsonc", text)).toEqual({
      status: "on",
      path: "/etc/opencode/eu-residency.jsonc",
      policy: {
        providers: {
          local: { rule: "trusted" },
          mistral: { rule: "trusted", evidence: "https://legal.example/dpa/mistral" },
        },
      },
    })
  })

  test("reports text that is not JSON", () => {
    expect(parsePolicy("p", "{ providers: ").status).toBe("invalid")
  })

  test("reports an unknown rule or a misspelt key instead of ignoring it", () => {
    expect(parsePolicy("p", `{ "providers": { "azure": { "rule": "global" } } }`).status).toBe("invalid")
    expect(parsePolicy("p", `{ "provider": {} }`).status).toBe("invalid")
    expect(parsePolicy("p", `{ "providers": { "azure": { "rule": "trusted", "region": "eu" } } }`).status).toBe(
      "invalid",
    )
  })
})

describe("policyPath", () => {
  test("sits beside OpenCode's system configuration", () => {
    expect([
      policyPath({}, "darwin"),
      policyPath({}, "linux"),
      policyPath({ ProgramData: "D:\\ProgramData" }, "win32"),
    ]).toEqual([
      "/Library/Application Support/opencode/eu-residency.jsonc",
      "/etc/opencode/eu-residency.jsonc",
      "D:\\ProgramData\\opencode\\eu-residency.jsonc",
    ])
  })

  test("can name another file for a trial", () => {
    expect(policyPath({ OPENCODE_EU_RESIDENCY_POLICY: " /tmp/trial.jsonc " }, "linux")).toBe("/tmp/trial.jsonc")
  })
})

describe("readPolicy", () => {
  test("is off without a policy file", async () => {
    expect(await readPolicy({ OPENCODE_EU_RESIDENCY_POLICY: path.join(directory, "missing.jsonc") }, "linux")).toEqual({
      status: "off",
    })
  })

  test("reads the named file", async () => {
    const file = path.join(directory, "policy.jsonc")
    await writeFile(file, `{ "providers": { "ollama": { "rule": "trusted" } } }`)
    expect(await readPolicy({ OPENCODE_EU_RESIDENCY_POLICY: file }, "linux")).toEqual({
      status: "on",
      path: file,
      policy: { providers: { ollama: { rule: "trusted" } } },
    })
  })
})

describe("the policy this fork ships", () => {
  test("is a valid policy that allows only local and self-hosted servers until an admin approves more", async () => {
    const file = new URL("../../../../../compliance/eu-residency.jsonc", import.meta.url).pathname
    const result = parsePolicy(file, await Bun.file(file).text())
    expect(result.status === "on" && Object.keys(result.policy.providers)).toEqual([
      "local",
      "ollama",
      "lmstudio",
      "vllm",
    ])
  })

  test("is still valid with every listed provider approved", async () => {
    const file = new URL("../../../../../compliance/eu-residency.jsonc", import.meta.url).pathname
    const approved = (await Bun.file(file).text()).replace(/^(\s*)\/\/ (".*": \{ "rule")/gm, "$1$2")
    const result = parsePolicy(file, approved)
    expect(result.status === "on" && Object.keys(result.policy.providers)).toEqual([
      "local",
      "ollama",
      "lmstudio",
      "vllm",
      "mistral",
      "scaleway",
      "ovhcloud",
      "stackit",
      "infomaniak",
      "berget",
      "amazon-bedrock",
      "google-vertex",
      "azure",
      "sap-ai-core",
    ])
  })
})

describe("amazon-bedrock rule", () => {
  test("reads its optional regions", () => {
    expect(
      parsePolicy("p", `{ "providers": { "amazon-bedrock": { "rule": "amazon-bedrock", "regions": ["eu-west-2"] } } }`),
    ).toEqual({
      status: "on",
      path: "p",
      policy: { providers: { "amazon-bedrock": { rule: "amazon-bedrock", regions: ["eu-west-2"] } } },
    })
  })

  test("refuses an empty region list, which would hide every model without saying why", () => {
    expect(parsePolicy("p", `{ "providers": { "b": { "rule": "amazon-bedrock", "regions": [] } } }`).status).toBe(
      "invalid",
    )
  })
})
