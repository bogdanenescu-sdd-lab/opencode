// A tiny stand-in for LM Studio that OpenCode discovers as a local provider. It answers /api/v1/models and streams
// /v1/chat/completions, so a real OpenCode turn (model call, tool call, second model call) runs without a real model.
// Usage: bun docs/e2e/fake-lmstudio.ts [port]   (default 47900). Set FAKE_LOG to a file path to log each request.

import { appendFileSync } from "node:fs"

const port = Number(process.argv[2] ?? process.env.FAKE_PORT ?? 47900)
const logFile = process.env.FAKE_LOG

type Message = { role: string; content?: unknown }

const textOf = (message: Message | undefined) =>
  typeof message?.content === "string"
    ? message.content
    : Array.isArray(message?.content)
      ? message.content.map((part: { text?: string }) => part.text ?? "").join("\n")
      : ""
type Body = { messages?: Message[]; tools?: Array<{ function?: { name?: string } }> }

const chunk = (delta: object, finish: string | null = null, extra: object = {}) =>
  `data: ${JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion.chunk", created: 1, model: "fake-model", choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`
const usageChunk = (prompt: number, completion: number) =>
  `data: ${JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion.chunk", created: 1, model: "fake-model", choices: [], usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion } })}\n\n`
const sse = (parts: string[], delayMs = 40) =>
  new Response(
    new ReadableStream({
      async start(controller) {
        for (const part of parts) {
          controller.enqueue(new TextEncoder().encode(part))
          await Bun.sleep(delayMs)
        }
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"))
        controller.close()
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  )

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
    if (logFile)
      appendFileSync(
        logFile,
        `${JSON.stringify({ roles: messages.map((m) => m.role), tools, last: textOf(last).slice(0, 160), system: textOf(messages[0]).slice(0, 100) })}\n`,
      )

    const wanted = textOf(last)
    // A request without tools is a helper call such as the session title.
    if (tools.length === 0)
      return sse([chunk({ role: "assistant", content: "Reading a file" }), chunk({}, "stop"), usageChunk(300, 4)])
    if (last?.role === "tool")
      return sse([
        chunk({ role: "assistant", content: "The file says hello." }),
        chunk({}, "stop"),
        usageChunk(1_300, 12),
      ])
    // Recent OpenCode builds offer file tools through Code Mode's `execute`, older ones offer `read` directly.
    // A compaction asks for a summary in a template: answer with each of its headings filled in.
    if (/summarize the conversation/i.test(wanted) || /summary template/i.test(wanted)) {
      const headings = wanted.split("\n").filter((line) => /^#{1,3} /.test(line.trim()))
      const body = (headings.length > 0 ? headings : ["## Goal"])
        .map((heading) => `${heading.trim()}\nThe user asked to read a README.`)
        .join("\n\n")
      return sse([chunk({ role: "assistant", content: body }), chunk({}, "stop"), usageChunk(2_000, 60)])
    }
    // "[spawn]" in the prompt makes the model start a subagent; "[slow]" makes it answer slowly.
    if (wanted.includes("[spawn]") && tools.includes("subagent"))
      return sse([
        chunk({ role: "assistant", content: "I'll ask a subagent. " }),
        chunk({
          tool_calls: [
            {
              index: 0,
              id: "call_fake_spawn",
              type: "function",
              function: {
                name: "subagent",
                arguments: JSON.stringify({
                  agent: "general",
                  description: "Say hello",
                  prompt: "Say hello in one sentence.",
                }),
              },
            },
          ],
        }),
        chunk({}, "tool_calls"),
        usageChunk(1_100, 30),
      ])
    const delay = wanted.includes("[slow]") ? 3_000 : 40
    const tool = tools.includes("read") ? "read" : tools.includes("execute") ? "execute" : (tools[0] ?? "read")
    const args = tool === "read" ? { path: "README.md" } : { code: "return 1 + 1" }
    return sse(
      [
        chunk({ role: "assistant", content: "Let me look at the file. " }),
        chunk({
          tool_calls: [
            {
              index: 0,
              id: "call_fake_1",
              type: "function",
              function: { name: tool, arguments: JSON.stringify(args) },
            },
          ],
        }),
        chunk({}, "tool_calls"),
        usageChunk(1_200, 40),
      ],
      delay,
    )
  },
})
console.log(`fake LM Studio on http://127.0.0.1:${port}`)
