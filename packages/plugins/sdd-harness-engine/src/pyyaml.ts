// PyYAML's yaml.safe_dump(data, sort_keys=False, allow_unicode=True) for the data a backlog file holds: mappings,
// lists, text, numbers, booleans and null. gen-harness writes the backlog overlay this way and commits it, so the
// port writes the same bytes: block style, empty collections as [] and {}, a list inside a mapping not indented,
// &idNNN anchors for an object written more than once, and PyYAML's choice of plain, single- or double-quoted text,
// folded at 80 columns. Ported from PyYAML 6's representer, serializer and emitter, reduced to these cases.

const BREAKS = "\n\x85  "
const SPACE_OR_BREAK = `\0 \t\r${BREAKS}`
const ESCAPES: Record<string, string> = {
  "\0": "0",
  "\x07": "a",
  "\x08": "b",
  "\x09": "t",
  "\x0a": "n",
  "\x0b": "v",
  "\x0c": "f",
  "\x0d": "r",
  "\x1b": "e",
  '"': '"',
  "\\": "\\",
  "\x85": "N",
  "\xa0": "_",
  " ": "L",
  " ": "P",
}
// PyYAML's implicit resolvers (YAML 1.1): text that would read back as something else is quoted. Python's $ also
// matches before a final line break.
const IMPLICIT = [
  /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)\n?$/,
  /^(?:[-+]?(?:[0-9][0-9_]*)\.[0-9_]*(?:[eE][-+][0-9]+)?|\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))\n?$/,
  /^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[0-9a-fA-F_]+|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)\n?$/,
  /^(?:<<)\n?$/,
  /^(?:~|null|Null|NULL|)\n?$/,
  /^(?:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]|[0-9][0-9][0-9][0-9]-[0-9][0-9]?-[0-9][0-9]?(?:[Tt]|[ \t]+)[0-9][0-9]?:[0-9][0-9]:[0-9][0-9](?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9][0-9]?(?::[0-9][0-9])?))?)\n?$/,
  /^(?:=)\n?$/,
]
const WIDTH = 80
const STEP = 2

export function safeDump(data: unknown) {
  const anchors = anchorsOf(data)
  const out = new Writer()
  const written = new Set<object>()

  const node = (value: unknown, context: { mapping?: boolean; simpleKey?: boolean }) => {
    if (value !== null && typeof value === "object") {
      const anchor = anchors.get(value)
      if (anchor && written.has(value)) return out.indicator(`*${anchor}`, true)
      written.add(value)
      if (anchor) out.indicator(`&${anchor}`, true)
      if (Array.isArray(value)) return sequence(value, context.mapping ?? false)
      return mapping(value as Record<string, unknown>)
    }
    out.push(true)
    scalar(value, context.simpleKey ?? false)
    out.pop()
  }

  const sequence = (items: unknown[], inMapping: boolean) => {
    if (items.length === 0) {
      out.indicator("[", true, true)
      return out.indicator("]", false)
    }
    // A list that is the value of a mapping key is written at the key's indent.
    out.push(false, inMapping && !out.indention)
    for (const item of items) {
      out.writeIndent()
      out.indicator("-", true, false, true)
      node(item, {})
    }
    out.pop()
  }

  const mapping = (entries: Record<string, unknown>) => {
    const keys = Object.keys(entries)
    if (keys.length === 0) {
      out.indicator("{", true, true)
      return out.indicator("}", false)
    }
    out.push(false)
    for (const key of keys) {
      out.writeIndent()
      node(key, { simpleKey: true })
      out.indicator(":", false)
      node(entries[key], { mapping: true })
    }
    out.pop()
  }

  const scalar = (value: unknown, simpleKey: boolean) => {
    if (value === null || value === undefined) return out.plain("null")
    if (value === true) return out.plain("true")
    if (value === false) return out.plain("false")
    if (typeof value === "number") return out.plain(number(value))
    const text = String(value)
    const analysis = analyze(text)
    const implicit = !IMPLICIT.some((pattern) => pattern.test(text))
    if (implicit && !(simpleKey && (analysis.empty || analysis.multiline)) && analysis.blockPlain) return out.plain(text)
    if (analysis.singleQuoted && !(simpleKey && analysis.multiline)) return out.singleQuoted(text)
    return out.doubleQuoted(text)
  }

  node(data, {})
  out.writeIndent()
  return out.text
}

function number(value: number) {
  if (Number.isInteger(value)) return String(value)
  if (Number.isNaN(value)) return ".nan"
  if (!Number.isFinite(value)) return value > 0 ? ".inf" : "-.inf"
  return String(value)
}

/** Objects written more than once get an anchor, numbered in the order their second use is met. */
function anchorsOf(data: unknown) {
  const seen = new Set<object>()
  const anchors = new Map<object, string>()
  const walk = (value: unknown) => {
    if (value === null || typeof value !== "object") return
    if (seen.has(value)) {
      if (!anchors.has(value)) anchors.set(value, `id${String(anchors.size + 1).padStart(3, "0")}`)
      return
    }
    seen.add(value)
    for (const item of Array.isArray(value) ? value : Object.values(value)) walk(item)
  }
  walk(data)
  return anchors
}

function analyze(text: string) {
  if (!text) return { empty: true, multiline: false, blockPlain: true, singleQuoted: true }
  const chars = Array.from(text)
  const flags = { block: false, lineBreaks: false, special: false, leadingSpace: false, leadingBreak: false }
  const more = { trailingSpace: false, trailingBreak: false, breakSpace: false, spaceBreak: false }
  if (text.startsWith("---") || text.startsWith("...")) flags.block = true
  let precededByWhitespace = true
  let followedByWhitespace = chars.length === 1 || SPACE_OR_BREAK.includes(chars[1] ?? "")
  let previousSpace = false
  let previousBreak = false
  chars.forEach((ch, index) => {
    if (index === 0) {
      if ("#,[]{}&*!|>'\"%@`".includes(ch)) flags.block = true
      if ("?:".includes(ch) && followedByWhitespace) flags.block = true
      if (ch === "-" && followedByWhitespace) flags.block = true
    } else {
      if (ch === ":" && followedByWhitespace) flags.block = true
      if (ch === "#" && precededByWhitespace) flags.block = true
    }
    if (BREAKS.includes(ch)) flags.lineBreaks = true
    if (!(ch === "\n" || (ch >= "\x20" && ch <= "\x7e"))) {
      const code = ch.codePointAt(0) ?? 0
      const printable = (code === 0x85 || (code >= 0xa0 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code < 0x10ffff)) && code !== 0xfeff
      if (!printable) flags.special = true
    }
    if (ch === " ") {
      if (index === 0) flags.leadingSpace = true
      if (index === chars.length - 1) more.trailingSpace = true
      if (previousBreak) more.breakSpace = true
      previousSpace = true
      previousBreak = false
    } else if (BREAKS.includes(ch)) {
      if (index === 0) flags.leadingBreak = true
      if (index === chars.length - 1) more.trailingBreak = true
      if (previousSpace) more.spaceBreak = true
      previousSpace = false
      previousBreak = true
    } else {
      previousSpace = false
      previousBreak = false
    }
    precededByWhitespace = SPACE_OR_BREAK.includes(ch)
    followedByWhitespace = index + 2 >= chars.length || SPACE_OR_BREAK.includes(chars[index + 2] ?? "")
  })
  const edges = flags.leadingSpace || flags.leadingBreak || more.trailingSpace || more.trailingBreak
  const blockPlain = !(edges || more.breakSpace || more.spaceBreak || flags.special || flags.lineBreaks || flags.block)
  const singleQuoted = !(more.breakSpace || more.spaceBreak || flags.special)
  return { empty: false, multiline: flags.lineBreaks, blockPlain, singleQuoted }
}

class Writer {
  text = ""
  column = 0
  whitespace = true
  indention = true
  indent: number | undefined = undefined
  private indents: (number | undefined)[] = []

  push(flow: boolean, indentless = false) {
    this.indents.push(this.indent)
    if (this.indent === undefined) this.indent = flow ? STEP : 0
    else if (!indentless) this.indent += STEP
  }

  pop() {
    this.indent = this.indents.pop()
  }

  write(data: string) {
    this.text += data
    this.column += Array.from(data).length
  }

  lineBreak() {
    this.text += "\n"
    this.whitespace = true
    this.indention = true
    this.column = 0
  }

  writeIndent() {
    const indent = this.indent ?? 0
    if (!this.indention || this.column > indent || (this.column === indent && !this.whitespace)) this.lineBreak()
    if (this.column < indent) {
      this.whitespace = true
      this.text += " ".repeat(indent - this.column)
      this.column = indent
    }
  }

  indicator(indicator: string, needWhitespace: boolean, whitespace = false, indention = false) {
    this.write(this.whitespace || !needWhitespace ? indicator : ` ${indicator}`)
    this.whitespace = whitespace
    this.indention = this.indention && indention
  }

  private breaks(chars: string[], start: number, end: number) {
    if (chars[start] === "\n") this.lineBreak()
    for (const br of chars.slice(start, end)) {
      if (br === "\n") this.lineBreak()
      else {
        this.text += br
        this.whitespace = true
        this.indention = true
        this.column = 0
      }
    }
    this.writeIndent()
  }

  plain(value: string) {
    if (!value) return
    if (!this.whitespace) this.write(" ")
    this.whitespace = false
    this.indention = false
    const chars = Array.from(value)
    let spaces = false
    let breaks = false
    let start = 0
    for (let end = 0; end <= chars.length; end++) {
      const ch = end < chars.length ? chars[end] : undefined
      if (spaces) {
        if (ch !== " ") {
          if (start + 1 === end && this.column > WIDTH) {
            this.writeIndent()
            this.whitespace = false
            this.indention = false
          } else this.write(chars.slice(start, end).join(""))
          start = end
        }
      } else if (breaks) {
        if (ch === undefined || !BREAKS.includes(ch)) {
          this.breaks(chars, start, end)
          this.whitespace = false
          this.indention = false
          start = end
        }
      } else if (ch === undefined || ` ${BREAKS}`.includes(ch)) {
        this.write(chars.slice(start, end).join(""))
        start = end
      }
      if (ch !== undefined) {
        spaces = ch === " "
        breaks = BREAKS.includes(ch)
      }
    }
  }

  singleQuoted(value: string) {
    this.indicator("'", true)
    const chars = Array.from(value)
    let spaces = false
    let breaks = false
    let start = 0
    for (let end = 0; end <= chars.length; end++) {
      const ch = end < chars.length ? chars[end] : undefined
      if (spaces) {
        if (ch === undefined || ch !== " ") {
          if (start + 1 === end && this.column > WIDTH && start !== 0 && end !== chars.length) this.writeIndent()
          else this.write(chars.slice(start, end).join(""))
          start = end
        }
      } else if (breaks) {
        if (ch === undefined || !BREAKS.includes(ch)) {
          this.breaks(chars, start, end)
          start = end
        }
      } else if (ch === undefined || ` ${BREAKS}`.includes(ch) || ch === "'") {
        if (start < end) {
          this.write(chars.slice(start, end).join(""))
          start = end
        }
      }
      if (ch === "'") {
        this.write("''")
        start = end + 1
      }
      if (ch !== undefined) {
        spaces = ch === " "
        breaks = BREAKS.includes(ch)
      }
    }
    this.indicator("'", false)
  }

  doubleQuoted(value: string) {
    this.indicator('"', true)
    const chars = Array.from(value)
    let start = 0
    for (let end = 0; end <= chars.length; end++) {
      const ch = end < chars.length ? chars[end] : undefined
      const code = ch === undefined ? 0 : (ch.codePointAt(0) ?? 0)
      const plain = ch !== undefined && ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd))
      if (ch === undefined || '"\\\x85  ﻿'.includes(ch) || !plain) {
        if (start < end) {
          this.write(chars.slice(start, end).join(""))
          start = end
        }
        if (ch !== undefined) {
          const escape = ESCAPES[ch]
          const hex = code.toString(16).toUpperCase()
          this.write(escape ? `\\${escape}` : code <= 0xff ? `\\x${hex.padStart(2, "0")}` : code <= 0xffff ? `\\u${hex.padStart(4, "0")}` : `\\U${hex.padStart(8, "0")}`)
          start = end + 1
        }
      }
      if (end > 0 && end < chars.length - 1 && (ch === " " || start >= end) && this.column + (end - start) > WIDTH) {
        const data = `${chars.slice(start, end).join("")}\\`
        if (start < end) start = end
        this.write(data)
        this.writeIndent()
        this.whitespace = false
        this.indention = false
        if (chars[start] === " ") this.write("\\")
      }
    }
    this.indicator('"', false)
  }
}
