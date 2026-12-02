import { describe, expect, test } from "bun:test"
import { hostProblem } from "./host.js"

describe("hostProblem", () => {
  test("accepts listed names, names under a listed domain, addresses and IPv4 ranges", () => {
    const rule = { hosts: ["llm.example.eu", "*.inference.example.eu", "203.0.113.7", "10.20.0.0/16"] }
    expect(
      [
        "https://llm.example.eu/v1",
        "https://gpu-1.inference.example.eu/v1",
        "http://203.0.113.7:8000/v1",
        "http://10.20.4.5:8888/v1",
      ].map((url) => hostProblem(rule, url)),
    ).toEqual([undefined, undefined, undefined, undefined])
  })

  test("refuses other addresses, including look-alike names", () => {
    const rule = { hosts: ["llm.example.eu", "*.inference.example.eu", "10.20.0.0/16"] }
    expect(
      [
        "https://llm.example.eu.attacker.com/v1",
        "https://inference.example.eu/v1",
        "https://evilinference.example.eu/v1",
        "http://10.21.0.1/v1",
      ].map((url) => hostProblem(rule, url)),
    ).toEqual([
      "its endpoint llm.example.eu.attacker.com is not an approved address",
      "its endpoint inference.example.eu is not an approved address",
      "its endpoint evilinference.example.eu is not an approved address",
      "its endpoint 10.21.0.1 is not an approved address",
    ])
  })

  test("with private, accepts local and private-network addresses but never resolves a name", () => {
    expect(
      [
        "http://localhost:11434/v1",
        "http://127.0.0.1:1234/v1",
        "http://192.168.1.20:8888/v1",
        "http://172.20.0.4/v1",
        "http://100.89.0.10:8888/v1",
        "http://[::1]:8000/v1",
        "http://[fd12:3456::1]/v1",
      ].map((url) => hostProblem({ private: true }, url)),
    ).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined])
    expect(
      ["http://8.8.8.8/v1", "http://172.32.0.1/v1", "http://gpu-box/v1", "http://[2001:db8::1]/v1"].map((url) =>
        hostProblem({ private: true }, url),
      ),
    ).toEqual([
      "its endpoint 8.8.8.8 is not an approved address",
      "its endpoint 172.32.0.1 is not an approved address",
      "its endpoint gpu-box is not an approved address",
      "its endpoint 2001:db8::1 is not an approved address",
    ])
  })

  test("hides a provider without an endpoint to check", () => {
    expect([hostProblem({ private: true }, undefined), hostProblem({ private: true }, "not a url")]).toEqual([
      "it has no endpoint address to check",
      "it has no endpoint address to check",
    ])
  })

  test("ignores a malformed range instead of matching everything", () => {
    expect(hostProblem({ hosts: ["10.0.0.0/40", "bad/8"] }, "http://10.0.0.1/v1")).toBe(
      "its endpoint 10.0.0.1 is not an approved address",
    )
  })
})
