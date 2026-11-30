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

const keywords = new Set(["if", "then", "else", "elif", "fi", "do", "done", "while", "until", "!", "{", "}", "time"])
const wrappers = new Set(["sudo", "env", "nohup", "exec", "command", "builtin", "nice"])

/**
 * The separate commands inside one command line, for checking each against permission rules. A rule such as
 * `git *` would otherwise match `git status && rm -rf x` as a whole, and a deny rule such as `rm *` would not match
 * it at all. Splits on `;`, `&&`, `||`, `|`, `&` and new lines outside quotes, adds the commands inside `$(...)` and
 * backticks, and drops grouping, shell keywords, leading `VAR=value` assignments and wrappers such as `sudo` and
 * `env`. When in doubt it splits more, which only means more is asked about.
 */
export function commandParts(command: string): ReadonlyArray<string> {
  const scanned = scan(command)
  return [...new Set([...scanned.parts.flatMap(normalize), ...scanned.nested.flatMap(commandParts)])].filter(
    (part) => part !== "",
  )
}

function scan(command: string) {
  const state = { parts: [] as string[], nested: [] as string[], current: "", quote: undefined as string | undefined }
  const flush = () => {
    state.parts.push(state.current)
    state.current = ""
  }
  for (let index = 0; index < command.length; index++) {
    const char = command[index]
    const next = command[index + 1]
    if (char === "\\" && state.quote !== "'") {
      state.current += char + (next ?? "")
      index++
      continue
    }
    if (state.quote === "'") {
      if (char === "'") state.quote = undefined
      state.current += char
      continue
    }
    // Substitutions run even inside double quotes.
    if (char === "$" && next === "(") {
      const end = closing(command, index + 2)
      state.nested.push(command.slice(index + 2, end))
      state.current += command.slice(index, end + 1)
      index = end
      continue
    }
    if (char === "`") {
      const end = command.indexOf("`", index + 1)
      const stop = end === -1 ? command.length : end
      state.nested.push(command.slice(index + 1, stop))
      state.current += command.slice(index, stop + 1)
      index = stop
      continue
    }
    if (state.quote === '"') {
      if (char === '"') state.quote = undefined
      state.current += char
      continue
    }
    if (char === "'" || char === '"') {
      state.quote = char
      state.current += char
      continue
    }
    const previous = command[index - 1]
    // `2>&1`, `&>` and `>&` are redirections, not separators.
    const redirection = char === "&" && (previous === ">" || previous === "<" || next === ">")
    if (char === "\n" || char === ";" || char === "|" || (char === "&" && !redirection)) {
      flush()
      if ((char === "&" || char === "|") && next === char) index++
      continue
    }
    state.current += char
  }
  flush()
  return state
}

/** Where the `)` closing a `$(` ends, counting nested parentheses. The end of the text when there is none. */
function closing(text: string, start: number) {
  let depth = 1
  for (let index = start; index < text.length; index++) {
    if (text[index] === "(") depth++
    if (text[index] === ")") depth--
    if (depth === 0) return index
  }
  return text.length
}

/**
 * One command without grouping, keywords and leading assignments. A wrapper such as `sudo -u root rm x` can't be
 * read reliably, so every tail of it is checked (`rm x` among them): a deny rule still matches, and an allow rule
 * has to cover every tail, so anything unclear is asked about.
 */
function normalize(part: string): ReadonlyArray<string> {
  const words = ungroup(part.trim())
    .split(/\s+/)
    .filter((word) => word !== "")
  const start = words.findIndex((word) => !keywords.has(word) && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
  if (start === -1) return []
  const rest = words.slice(start)
  if (!wrappers.has(rest[0])) return [rest.join(" ")]
  return rest.map((_, index) => rest.slice(index).join(" "))
}

/** Drops a subshell's or group's opening or closing bracket left over from splitting, keeping balanced ones. */
function ungroup(part: string): string {
  const count = (char: string) => part.split(char).length - 1
  if (/^[({]/.test(part) && count(part[0]) > count(part[0] === "(" ? ")" : "}")) return ungroup(part.slice(1).trim())
  if (/[)}]$/.test(part) && count(part.at(-1) ?? "") > count(part.at(-1) === ")" ? "(" : "{"))
    return ungroup(part.slice(0, -1).trim())
  if (part.startsWith("(") && part.endsWith(")") && closing(part, 1) === part.length - 1)
    return ungroup(part.slice(1, -1).trim())
  return part
}
