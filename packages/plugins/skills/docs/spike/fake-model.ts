// A stand-in for LM Studio for the skills spike and end-to-end checks. OpenCode discovers it as a local provider.
// "[skill:<id>]" in the prompt makes the model call the skill tool, and "[then-skill:<id>]" in a tool result makes it
// load another skill in the same turn, and "[read:<path>]" makes it read a file; anything else gets a plain answer. Every request is
// logged to $FAKE_LOG with its whole system prompt, its tools and its last message, so a check can look for markers.
// Usage: bun docs/spike/fake-model.ts [port]   (default 47910)

import { appendFileSync } from "node:fs"

const port = Number(process.argv[2] ?? 47910)
const logFile = process.env.FAKE_LOG

type Message = { role: string; content?: unknown }
type Body = { messages?: Message[]; tools?: Array<{ function?: { name?: string } }> } & Record<string, unknown>

const textOf = (message: Message | undefined) =>
  typeof message?.content === "string"
    ? message.content
    : Array.isArray(message?.content)
      ? message.content.map((part: { text?: string }) => part.text ?? "").join("\n")
      : ""

const chunk = (delta: object, finish: string | null = null) =>
  `data: ${JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion.chunk", created: 1, model: "fake-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const usage = `data: ${JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion.chunk", created: 1, model: "fake-model", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } })}\n\n`
const sse = (parts: string[]) =>
  new Response(`${[...parts, usage].join("")}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } })
const say = (text: string) => sse([chunk({ role: "assistant", content: text }), chunk({}, "stop")])
const call = (name: string, args: object) =>
  sse([
    chunk({
      role: "assistant",
      tool_calls: [
        { index: 0, id: `call_${Date.now()}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
      ],
    }),
    chunk({}, "tool_calls"),
  ])

Bun.serve({
  port,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/api/v1/models")
      return Response.json({
        models: [
          {
            type: "llm",
            key: "fake-model",
            display_name: "Fake model",
            architecture: "fake",
            loaded_instances: [{ config: { context_length: 32768 } }],
            max_context_length: 32768,
            capabilities: { vision: false, trained_for_tool_use: true },
          },
        ],
      })
    if (url.pathname !== "/v1/chat/completions") return new Response("not found", { status: 404 })
    const body = (await request.json()) as Body
    const messages = body.messages ?? []
    const tools = (body.tools ?? []).flatMap((tool) => (tool.function?.name ? [tool.function.name] : []))
    const last = messages.at(-1)
    const system = messages
      .filter((message) => message.role === "system")
      .map(textOf)
      .join("\n")
    if (logFile)
      appendFileSync(
        logFile,
        `${JSON.stringify({ tools, roles: messages.map((message) => message.role), last: { role: last?.role, text: textOf(last).slice(0, 4000) }, system, options: Object.fromEntries(Object.entries(body).filter(([key]) => key !== "messages" && key !== "tools")), messages: messages.map((message) => ({ role: message.role, text: textOf(message).slice(0, 4000) })) })}\n`,
      )
    if (tools.length === 0) return say("Spike title")
    // A compaction asks for a summary in a template: answer with each of its headings filled in.
    const wanted = textOf(last)
    if (/summarize the conversation/i.test(wanted) || /summary template/i.test(wanted)) {
      const headings = wanted.split("\n").filter((line) => /^#{1,3} /.test(line.trim()))
      return say(
        (headings.length > 0 ? headings : ["## Goal"])
          .map((heading) => `${heading.trim()}\nThe user tried some skills.`)
          .join("\n\n"),
      )
    }
    // "[then-skill:<id>]" in a tool result makes the model load that skill next, in the same turn.
    const then = /\[then-skill:([\w:-]+)\]/.exec(textOf(last))?.[1]
    if (last?.role === "tool" && then && tools.includes("skill")) return call("skill", { id: then })
    if (last?.role === "tool") return say(`TOOL-SAW: ${textOf(last).slice(0, 300)}`)
    // "[read:<path>]" makes the model read a file through Code Mode's `execute`, or the `read` tool when offered.
    const file = /\[read:([^\]]+)\]/.exec(textOf(last))?.[1]
    if (file && last?.role === "user" && tools.includes("read")) return call("read", { path: file })
    if (file && last?.role === "user" && tools.includes("execute"))
      return call("execute", { code: `return await tools.read({ path: ${JSON.stringify(file)} })` })
    const skill = /\[skill:([\w:/-]+)\]/.exec(textOf(last))?.[1]
    if (skill && tools.includes("skill")) return call("skill", { id: skill })
    return say(`plain answer to: ${textOf(last).slice(0, 80)}`)
  },
})
console.log(`fake model on http://127.0.0.1:${port}`)
