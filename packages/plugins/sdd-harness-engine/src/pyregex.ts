// Regular expressions written for Python (in profiles, project files and gen-harness's own code), made usable in
// JavaScript with the same meaning:
//   * a leading global flag group, (?i) or (?ms), becomes JavaScript flags (Bun accepts only the scoped (?i:...));
//   * (?P<name>...) and (?P=name) become (?<name>...) and \k<name>;
//   * \A and \Z become start and end of input;
//   * without multiline mode, Python's $ also matches just before a final newline; it becomes (?=\n?$).

const FLAGS = /^\(\?([aiLmsux]+)\)/

export function pyRegex(pattern: string, flags = "") {
  const leading = FLAGS.exec(pattern)
  const own = (leading?.[1] ?? "").replace(/[aLux]/g, "")
  const all = [...new Set([...flags, ...own])].join("")
  const body = leading ? pattern.slice(leading[0].length) : pattern
  return new RegExp(translate(body, all.includes("m")), all)
}

/** Python's re.match: the pattern must match at the start of the text (not necessarily to its end). */
export function pyMatch(regex: RegExp, text: string) {
  const anchored = new RegExp(`^(?:${regex.source})`, regex.flags.replace("g", ""))
  return anchored.exec(text)
}

/** Python's re.fullmatch. */
export function pyFullMatch(regex: RegExp, text: string) {
  return new RegExp(`^(?:${regex.source})$`, regex.flags.replace(/[gm]/g, "")).exec(text)
}

function translate(pattern: string, multiline: boolean) {
  const out: string[] = []
  let inClass = false
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern.charAt(index)
    if (char === "\\") {
      const next = pattern.charAt(index + 1)
      index++
      if (!inClass && next === "Z") out.push("(?![\\s\\S])")
      else if (!inClass && next === "A") out.push("(?<![\\s\\S])")
      else out.push(char + next)
      continue
    }
    if (inClass) {
      if (char === "]") inClass = false
      out.push(char)
      continue
    }
    if (char === "[") {
      inClass = true
      out.push(char)
      // A ] right after [ or [^ is a literal in both engines; keep it inside the class.
      if (pattern.charAt(index + 1) === "^") out.push(pattern.charAt(++index))
      if (pattern.charAt(index + 1) === "]") out.push(`\\${pattern.charAt(++index)}`)
      continue
    }
    if (pattern.startsWith("(?P<", index)) {
      out.push("(?<")
      index += 3
      continue
    }
    if (pattern.startsWith("(?P=", index)) {
      const end = pattern.indexOf(")", index)
      out.push(`\\k<${pattern.slice(index + 4, end)}>`)
      index = end
      continue
    }
    out.push(char === "$" && !multiline ? "(?=\\n?$)" : char)
  }
  return out.join("")
}
