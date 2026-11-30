// Calls the Langfuse plugin's RPC on a running OpenCode server, as the screens do.
// Usage: OPENCODE_URL=http://127.0.0.1:47851 OPENCODE_PASSWORD=... OPENCODE_DIRECTORY=/path/to/project \
//        bun docs/e2e/rpc.ts status | summary <sessionID> | rate <sessionID> <traceId> good|bad

const url = process.env.OPENCODE_URL ?? "http://127.0.0.1:4096"
const password = process.env.OPENCODE_PASSWORD
const directory = process.env.OPENCODE_DIRECTORY ?? process.cwd()
const [method, sessionID, traceId, rating] = process.argv.slice(2)
if (method !== "status" && method !== "summary" && method !== "rate")
  throw new Error("Usage: rpc.ts status | summary <sessionID> | rate <sessionID> <traceId> good|bad")

const response = await fetch(`${url}/api/rpc/opencode.langfuse/${method}?directory=${encodeURIComponent(directory)}`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    ...(password === undefined
      ? {}
      : { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` }),
  },
  body: JSON.stringify({
    input: method === "summary" ? { sessionID } : method === "rate" ? { sessionID, traceId, rating } : {},
  }),
})
if (!response.ok) throw new Error(`HTTP ${response.status} ${await response.text()}`)
console.log(JSON.stringify(((await response.json()) as { output?: unknown }).output ?? null, null, 2))
