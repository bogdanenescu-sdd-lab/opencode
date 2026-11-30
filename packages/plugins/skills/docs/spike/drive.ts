// Drives the spike against a running OpenCode server: one session, then each check in turn, waiting for each to finish.
// Usage: OPENCODE_URL=http://127.0.0.1:47911 OPENCODE_PASSWORD=e2e bun docs/spike/drive.ts

const url = process.env.OPENCODE_URL ?? "http://127.0.0.1:4096"
const password = process.env.OPENCODE_PASSWORD
const headers = {
  "content-type": "application/json",
  ...(password === undefined
    ? {}
    : { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` }),
}

const request = async (method: string, path: string, body?: object) => {
  const response = await fetch(`${url}${path}`, {
    method,
    headers,
    signal: AbortSignal.timeout(60_000),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${text}`)
  return text === "" ? undefined : (JSON.parse(text) as Record<string, unknown>)
}
const unwrap = (value: Record<string, unknown> | undefined) => (value?.data ?? value) as Record<string, unknown>

const created = unwrap(await request("POST", "/api/session", { model: { providerID: "lmstudio", id: "fake-model" } }))
const session = String(created.id)
console.log(`session ${session}`)

const wait = () =>
  request("POST", `/api/experimental/session/${session}/wait`).catch((error) => console.log(`wait: ${error}`))

const steps: Array<[string, () => Promise<unknown>]> = [
  ["a: plain prompt", () => request("POST", `/api/session/${session}/prompt`, { text: "hello" })],
  ["e: skill greet", () => request("POST", `/api/session/${session}/prompt`, { text: "[skill:greet]" })],
  ["c: skill blocked", () => request("POST", `/api/session/${session}/prompt`, { text: "[skill:blocked]" })],
  ["c: skill asked", () => request("POST", `/api/session/${session}/prompt`, { text: "[skill:asked]" })],
  [
    "b: command args",
    () => request("POST", `/api/session/${session}/command`, { name: "spike-args", text: "one two" }),
  ],
  ["d: command fork", () => request("POST", `/api/session/${session}/command`, { name: "spike-fork", text: "do it" })],
]
for (const [name, run] of steps) {
  console.log(`--- ${name}`)
  await run().catch((error) => console.log(`error: ${error}`))
  await wait()
}

const context = (unwrap(await request("GET", `/api/session/${session}/context`)) ?? []) as unknown
console.log(JSON.stringify(context).slice(0, 200))
