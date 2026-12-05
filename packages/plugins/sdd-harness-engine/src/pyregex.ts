// Regular expressions written for Python (in profiles, project files and gen-harness's own code), made usable in
// JavaScript. Bun's engine accepts inline flags such as (?i:...); what differs is renamed here.

/** A Python regex as a JavaScript one: (?P<name>) and (?P=name) groups, \Z and \A anchors. */
export function pyRegex(pattern: string, flags = "") {
  const translated = pattern
    .replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/g, "(?<$1>")
    .replace(/\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/g, "\\k<$1>")
    .replace(/\\Z/g, "(?![\\s\\S])")
    .replace(/\\A/g, "(?<![\\s\\S])")
  return new RegExp(translated, flags)
}
