// Sends prompts and commands to a running OpenCode server, one session, waiting for each to finish.
// Each argument is a prompt, or a command when it starts with "/": "/greet Ada" runs command "greet" with "Ada".
// "!compact" compacts the session. Set OPENCODE_SESSION to continue an existing session instead of starting one, and
// OPENCODE_MODEL (provider/model) to use another model than the fake one.
// Usage: OPENCODE_URL=http://127.0.0.1:47911 OPENCODE_PASSWORD=e2e bun docs/e2e/turns.ts "[skill:debug]" "/greet Ada"
// Prints the session ID, then the session's messages as JSON lines when every step is done.

const url = process.env.OPENCODE_URL ?? "http://127.0.0.1:4096"
const password = process.env.OPENCODE_PASSWORD
const headers = {
  "content-type": "application/json",
  ...(password === undefined
    ? {}
    : { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` }),
}

/** `provider/model` as OpenCode's model reference. */
function modelRef(text: string) {
  const slash = text.indexOf("/")
  return { providerID: text.slice(0, slash), id: text.slice(slash + 1) }
}

const request = async (method: string, path: string, body?: object) => {
  const response = await fetch(`${url}${path}`, {
    method,
    headers,
    signal: AbortSignal.timeout(90_000),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${text}`)
  if (text === "") return undefined
  const parsed = JSON.parse(text) as { data?: unknown }
  return parsed.data ?? parsed
}

const session = (
  process.env.OPENCODE_SESSION === undefined
    ? await request("POST", "/api/session", { model: modelRef(process.env.OPENCODE_MODEL ?? "lmstudio/fake-model") })
    : { id: process.env.OPENCODE_SESSION }
) as { id: string }
console.log(`session ${session.id}`)

for (const step of process.argv.slice(2)) {
  const command = /^\/(\S+)\s*([\s\S]*)$/.exec(step)
  await (
    step === "!compact"
      ? request("POST", `/api/session/${session.id}/compact`, {})
      : command
        ? request("POST", `/api/session/${session.id}/command`, { name: command[1], text: command[2] })
        : request("POST", `/api/session/${session.id}/prompt`, { text: step })
  ).catch((error) => console.log(`error: ${error}`))
  await request("POST", `/api/experimental/session/${session.id}/wait`).catch((error) => console.log(`wait: ${error}`))
}

const messages = (await request("GET", `/api/session/${session.id}/context`)) as ReadonlyArray<unknown>
for (const message of messages) console.log(JSON.stringify(message))
