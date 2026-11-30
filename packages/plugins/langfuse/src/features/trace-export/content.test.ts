import { describe, expect, test } from "bun:test"
import { asJson, protect, redact, truncate } from "./content.js"

// [what it is, text containing it, the part that must not survive]
const secrets: ReadonlyArray<readonly [string, string, string]> = [
  ["an OpenAI style key", "key is sk-proj-abcdefghijklmnopqrstuvwx1234 ok", "abcdefghijklmnopqrstuvwx1234"],
  ["an Anthropic style key", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz", "abcdefghijklmnopqrstuvwxyz"],
  ["Langfuse keys", "pk-lf-1234567890abcdef12345678 and sk-lf-1234567890abcdef12345678", "1234567890abcdef12345678"],
  ["a GitHub token", "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "abcdefghijklmnopqrstuvwxyz0123456789"],
  [
    "a fine-grained GitHub token",
    "github_pat_11ABCDEFG0abcdefghijklmnopqrstuvwxyz_0123456789",
    "11ABCDEFG0abcdefghijklmnopqrstuvwxyz",
  ],
  ["a GitLab token", "glpat-abcdefghij1234567890", "abcdefghij1234567890"],
  ["a Slack token", "xoxb-1234567890-abcdefghij", "1234567890-abcdefghij"],
  ["an AWS access key id", "AKIAIOSFODNN7EXAMPLE", "IOSFODNN7EXAMPLE"],
  ["a Google API key", "AIzaSyA-abcdefghijklmnopqrstuvwxyz123456", "abcdefghijklmnopqrstuvwxyz123456"],
  ["an npm token", "npm_abcdefghijklmnopqrstuvwxyz0123456789", "abcdefghijklmnopqrstuvwxyz0123456789"],
  ["a JSON web token", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop", "abcdefghijklmnop"],
  ["a bearer token", "Authorization: Bearer abcdefghijklmnop12345678", "abcdefghijklmnop12345678"],
  ["a basic auth header", "curl -H 'Authorization: Basic dXNlcjpwYXNzd29yZA=='", "dXNlcjpwYXNzd29yZA"],
  ["credentials in a URL", "git clone https://user:hunter2pass@example.com/repo.git", "hunter2pass"],
  ["a password assignment", "password: hunter2", "hunter2"],
  ["an environment variable", "export OPENAI_API_KEY=abc123def456ghi789", "abc123def456ghi789"],
  ["a JSON secret", '{"client_secret": "a1b2c3d4e5f6"}', "a1b2c3d4e5f6"],
  [
    "a long random value after a secret name",
    "token = Zm9vYmFyYmF6cXV4cXV1eHF1dXV4Zm9v",
    "Zm9vYmFyYmF6cXV4cXV1eHF1dXV4Zm9v",
  ],
]

describe("redact", () => {
  for (const [name, text, secret] of secrets)
    test(`removes ${name}`, () => {
      const result = redact(text)
      expect(result).toContain("[REDACTED]")
      expect(result).not.toContain(secret)
    })

  test("the secret itself is gone, and the text around it stays", () => {
    expect(redact("Use sk-proj-abcdefghijklmnopqrstuvwx1234 to call the API")).toBe("Use [REDACTED] to call the API")
    expect(redact("password: hunter2 and more")).toBe("password: [REDACTED] and more")
    expect(redact('{"api_key": "a1b2c3d4e5"}')).toBe('{"api_key": "[REDACTED]"}')
    expect(redact("git clone https://user:hunter2pass@example.com/repo.git")).toBe(
      "git clone https://[REDACTED]@example.com/repo.git",
    )
  })

  test("a whole private key block is replaced, even when the end is missing", () => {
    const key = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nabcdef\n-----END RSA PRIVATE KEY-----"
    expect(redact(`before\n${key}\nafter`)).toBe("before\n[REDACTED private key]\nafter")
    expect(redact("-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg")).toBe("[REDACTED private key]")
  })

  test("leaves ordinary text and code alone", () => {
    for (const text of [
      "The model used 5000 tokens: input 4000, output 1000.",
      "const token = await getToken()",
      "if (password === undefined) return",
      "tokens: 5",
      "export function secretSauce(input: string) { return input }",
      "Read src/auth/password.ts and update the validation",
      "api_key: string",
      "Ask for sk- prefixes in the docs",
      "https://example.com/path?x=1",
      "user@example.com",
    ])
      expect(redact(text)).toBe(text)
  })

  // Each of these made a pattern rescan a long run of characters from every position in it, which takes seconds on
  // output the size of a minified file. Redaction runs on every prompt, answer and tool result, so it must stay linear.
  const hostile: Record<string, string> = {
    letters: "a".repeat(250_000),
    "a password followed by colons": `password${":".repeat(50_000)}`,
    assignments: "token=".repeat(40_000),
    "dotted words, like a URL scheme": "a.".repeat(125_000),
    "a long run that starts like a token": "eyJ-".repeat(62_500),
    "a dotted run that starts like a token": `eyJ${".a".repeat(125_000)}`,
    "authorization words": "Bearer ".repeat(30_000),
    "URLs without credentials": "http://a:".repeat(25_000),
  }
  for (const [name, input] of Object.entries(hostile))
    test(`is fast on ${name}`, () => {
      const started = performance.now()
      redact(input)
      expect(performance.now() - started).toBeLessThan(250)
    })

  test("still redacts a token that follows a long run, and one inside a URL", () => {
    expect(redact(`${"eyJ-".repeat(1_000)} eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl`)).toEndWith(" [REDACTED]")
    expect(redact("see https://user:hunter22@example.com/x")).toBe("see https://[REDACTED]@example.com/x")
  })
})

describe("truncate", () => {
  test("keeps short text and cuts long text with a note of how much was left out", () => {
    expect(truncate("short", 10)).toBe("short")
    expect(truncate("0123456789", 10)).toBe("0123456789")
    expect(truncate("0123456789ABCDE", 10)).toBe("0123456789\n… [truncated 5 characters]")
  })

  test("does not leave half of a surrogate pair", () => {
    const text = `${"a".repeat(9)}😀tail`
    const cut = truncate(text, 10)
    expect(cut.startsWith("a".repeat(9))).toBe(true)
    expect(cut).not.toMatch(/[\uD800-\uDBFF]\n/)
  })
})

describe("protect", () => {
  test("redacts before cutting, so a cut never leaves part of a secret", () => {
    const secret = "sk-proj-abcdefghijklmnopqrstuvwx1234"
    const text = `${"x".repeat(95)}${secret}`
    const result = protect(text, 100)
    expect(result).not.toContain("sk-proj")
    expect(result).not.toContain("abcdefgh")
  })

  test("limits the work done on huge input", () => {
    const started = performance.now()
    const result = protect("y".repeat(5_000_000), 1_000)
    expect(result.length).toBeLessThan(1_100)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe("asJson", () => {
  test("passes JSON through and turns other text into a JSON string", () => {
    expect(asJson('{"a":1}')).toBe('{"a":1}')
    expect(asJson("plain text")).toBe('"plain text"')
    expect(asJson('{"a": [1, 2')).toBe('"{\\"a\\": [1, 2"')
    expect(asJson("")).toBe('""')
  })
})
