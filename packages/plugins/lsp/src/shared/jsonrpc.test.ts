import { describe, expect, test } from "bun:test"
import { concat, decode, encode } from "./jsonrpc.js"

const bytes = (text: string) => new TextEncoder().encode(text)

describe("jsonrpc framing", () => {
  test("round-trips messages, counting the length in bytes", () => {
    const framed = concat(encode({ id: 1, text: "héllo ✓" }), encode({ id: 2 }))
    expect(decode(framed)).toEqual({ messages: [{ id: 1, text: "héllo ✓" }, { id: 2 }], rest: new Uint8Array(0) })
  })

  test("keeps an incomplete message for the next chunk", () => {
    const framed = encode({ id: 1, method: "initialized" })
    const first = decode(framed.subarray(0, 10))
    expect(first.messages).toEqual([])
    const second = decode(concat(first.rest, framed.subarray(10)))
    expect(second.messages).toEqual([{ id: 1, method: "initialized" }])
  })

  test("skips a header without a length and a body that isn't JSON", () => {
    const framed = concat(
      concat(bytes("X-Other: 1\r\n\r\n"), concat(bytes("Content-Length: 3\r\n\r\nnot"), encode({ id: 3 }))),
      new Uint8Array(0),
    )
    expect(decode(framed).messages).toEqual([{ id: 3 }])
  })
})
