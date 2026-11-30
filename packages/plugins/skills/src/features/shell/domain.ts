// Finds the shell commands a skill wants run before the model reads it: `` !`command` `` inline, or a fenced block
// opened with ```! . Ordinary fenced code blocks are examples, so commands inside them are left alone.

export interface Placeholder {
  /** Where the placeholder starts and ends in the text, end exclusive. */
  readonly start: number
  readonly end: number
  readonly command: string
}

const fence = /^```(!?)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm
const inline = /!`([^`\n]+)`/g

export function findPlaceholders(text: string): ReadonlyArray<Placeholder> {
  const blocks = [...text.matchAll(fence)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    run: match[1] === "!",
    command: match[2].trimEnd(),
  }))
  const inBlock = (index: number) => blocks.some((block) => index >= block.start && index < block.end)
  return [
    ...blocks
      .filter((block) => block.run && block.command.trim() !== "")
      .map((block) => ({ start: block.start, end: block.end, command: block.command })),
    ...[...text.matchAll(inline)]
      .filter((match) => !inBlock(match.index))
      .map((match) => ({ start: match.index, end: match.index + match[0].length, command: match[1].trim() })),
  ].toSorted((a, b) => a.start - b.start)
}

/** Puts each command's output where its placeholder was. `outputs` is in the order of `placeholders`. */
export function fillPlaceholders(
  text: string,
  placeholders: ReadonlyArray<Placeholder>,
  outputs: ReadonlyArray<string>,
) {
  const { result, last } = placeholders.reduce(
    (state, placeholder, index) => ({
      result: state.result + text.slice(state.last, placeholder.start) + (outputs[index] ?? ""),
      last: placeholder.end,
    }),
    { result: "", last: 0 },
  )
  return result + text.slice(last)
}

/** A command's output as the model sees it: trimmed, and cut to `max` characters with a note. */
export function formatOutput(output: string, max: number) {
  const trimmed = output.replace(/\s+$/, "")
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, max)}\n… [${trimmed.length - max} more characters]`
}
