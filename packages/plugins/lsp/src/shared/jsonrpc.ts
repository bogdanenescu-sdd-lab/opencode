import { Option, Schema } from "effect"

// The Language Server Protocol frames each JSON-RPC message with a Content-Length header counted in bytes.

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const separator = [13, 10, 13, 10]
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

export function encode(message: unknown) {
  const body = encoder.encode(JSON.stringify(message))
  const header = encoder.encode(`Content-Length: ${body.byteLength}\r\n\r\n`)
  const framed = new Uint8Array(header.byteLength + body.byteLength)
  framed.set(header)
  framed.set(body, header.byteLength)
  return framed
}

/** Splits every complete message off the front of `buffer`; the rest waits for more bytes. */
export function decode(buffer: Uint8Array, messages: unknown[] = []): { messages: unknown[]; rest: Uint8Array } {
  const end = headerEnd(buffer)
  if (end === -1) return { messages, rest: buffer }
  const start = end + separator.length
  const length = Number(/Content-Length: *(\d+)/i.exec(decoder.decode(buffer.subarray(0, end)))?.[1])
  // A header block without a length can't be framed; skip it and resynchronise on the next one.
  if (!Number.isFinite(length)) return decode(buffer.subarray(start), messages)
  if (buffer.byteLength < start + length) return { messages, rest: buffer }
  const message = decodeJson(decoder.decode(buffer.subarray(start, start + length)))
  return decode(buffer.subarray(start + length), Option.isSome(message) ? [...messages, message.value] : messages)
}

export function concat(left: Uint8Array, right: Uint8Array) {
  if (left.byteLength === 0) return right
  const joined = new Uint8Array(left.byteLength + right.byteLength)
  joined.set(left)
  joined.set(right, left.byteLength)
  return joined
}

function headerEnd(buffer: Uint8Array) {
  const last = buffer.byteLength - separator.length
  for (let index = 0; index <= last; index++) {
    if (separator.every((byte, offset) => buffer[index + offset] === byte)) return index
  }
  return -1
}
