// Sends one prompt to a running OpenCode server and waits for the turn to finish.
// Usage: OPENCODE_URL=http://127.0.0.1:47821 OPENCODE_PASSWORD=... bun docs/e2e/run-turn.ts "prompt text" [provider/model]

const url = process.env.OPENCODE_URL ?? "http://127.0.0.1:4096"
const password = process.env.OPENCODE_PASSWORD
const headers = {
  "content-type": "application/json",
  ...(password === undefined
    ? {}
    : { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` }),
}
const [providerID = "lmstudio", id = "fake-model"] = (process.argv[3] ?? "lmstudio/fake-model").split("/")

const call = async (method: string, path: string, body?: object) => {
  const response = await fetch(`${url}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${await response.text()}`)
  return response.json() as Promise<Record<string, unknown>>
}

// Responses are wrapped as { data: ... }.
const created = await call("POST", "/api/session", { model: { providerID, id } })
const session = (created.data ?? created) as { id: string }
if (typeof session.id !== "string") throw new Error(`Unexpected response: ${JSON.stringify(created)}`)
console.log(`session ${session.id}`)
await call("POST", `/api/session/${session.id}/prompt`, {
  text: process.argv[2] ?? "Read README.md and tell me what it says",
})

const deadline = Date.now() + 120_000
let seenRunning = false
while (Date.now() < deadline) {
  const active = (await call("GET", "/api/session/active")) as Record<string, unknown>
  const running = session.id in active
  seenRunning ||= running
  if (seenRunning && !running) break
  await Bun.sleep(500)
}
const context = (await call("GET", `/api/session/${session.id}/context`)) as { data: Array<{ type: string }> }
console.log(`turn finished; messages: ${context.data.map((message) => message.type).join(", ")}`)
console.log(`SESSION_ID=${session.id}`)
