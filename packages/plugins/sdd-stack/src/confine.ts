// Ready-made sandboxes for the execution port (`sandbox.preset`), so containment is prevention instead of detection.
// Ported from gen-harness confine.py.
//
//   seatbelt   macOS `sandbox-exec`: everything may be read; files may be written only in the task's working folder,
//              the temporary folders and `sandbox.write_paths`.
//   bwrap      Linux bubblewrap: the file system is mounted read-only, the same places are writable.
//   auto       seatbelt on macOS, bwrap on Linux.
//
// The places in `sandbox.read_deny` (ssh and cloud keys, git credentials, the project's own `.env`) cannot be read
// inside a preset. The macOS keychain is not a file and is not covered. `sandbox.network: false` also cuts the network.

import { existsSync, lstatSync, realpathSync, statSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { shellQuote } from "./execenv.js"

export const PRESETS = ["", "auto", "seatbelt", "bwrap"]
export const BINARY: Record<string, string> = { seatbelt: "sandbox-exec", bwrap: "bwrap" }

export function resolve(preset: string) {
  if (preset === "auto") return process.platform === "darwin" ? "seatbelt" : "bwrap"
  return preset
}

/** A message when the preset's tool is not installed, else undefined. */
export function missing(preset: string) {
  const name = resolve(preset)
  if (!name) return undefined
  const binary = BINARY[name]
  if (!binary) return `unknown sandbox.preset '${preset}' (known: auto, seatbelt, bwrap)`
  return Bun.which(binary) ? undefined : `sandbox.preset '${preset}' needs \`${binary}\`, which is not installed`
}

/** The folders a sandboxed command may write: its working folder, the temporary folders, the extra ones. */
export function writable(workdir: string, extra: string[]) {
  return [...new Set([real(workdir), real(tmpdir()), real("/tmp"), ...extra.map(real)])]
}

/**
 * The paths a sandboxed command may not read: `read_deny` with `~` and `{project}` filled in, as they exist on this
 * machine. The working folder itself and the folders it lies in are never hidden; a file inside it can be.
 */
export function hidden(readDeny: string[], project: string, workdir: string) {
  const out: string[] = []
  for (const entry of readDeny) {
    if (entry.includes("{project}") && !project) continue
    const place = real(entry.replaceAll("{project}", project))
    const holdsWork = workdir === place || workdir.startsWith(`${place.replace(/\/+$/, "")}${path.sep}`)
    if (lexists(place) && !holdsWork && !out.includes(place)) out.push(place)
  }
  return out
}

/** The shell command that runs `cmd` inside the preset's sandbox. */
export function command(preset: string, cmd: string, workdir: string, writePaths: string[], network: boolean, readDeny: string[] = [], project = "") {
  const name = resolve(preset)
  const places = writable(workdir, writePaths)
  const secret = hidden(readDeny, project, real(workdir))
  if (name === "seatbelt") {
    const allow = places.map((place) => `(subpath "${place}")`).join(" ")
    const deny = secret.map((place) => `(subpath "${place}")`).join(" ")
    const profile =
      "(version 1)(allow default)(deny file-write*)" +
      `(allow file-write* ${allow} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))` +
      (secret.length > 0 ? `(deny file-read* file-write* ${deny})` : "") +
      (network ? "" : "(deny network*)")
    return `sandbox-exec -p ${shellQuote(profile)} /bin/sh -c ${shellQuote(cmd)}`
  }
  if (name === "bwrap") {
    const binds = places
      .filter((place) => existsSync(place) && statSync(place).isDirectory())
      .map((place) => `--bind ${shellQuote(place)} ${shellQuote(place)}`)
      .join(" ")
    const hide = secret
      .map((place) => (existsSync(place) && statSync(place).isDirectory() ? `--tmpfs ${shellQuote(place)}` : `--ro-bind /dev/null ${shellQuote(place)}`))
      .join(" ")
    return `bwrap --ro-bind / / --dev /dev --proc /proc ${binds} ${hide} --die-with-parent${network ? "" : " --unshare-net"} /bin/sh -c ${shellQuote(cmd)}`
  }
  throw new Error(`unknown sandbox.preset '${preset}'`)
}

/** os.path.realpath with ~ expanded: links resolved for the part of the path that exists. */
export function real(file: string): string {
  // Like Python's expanduser, HOME as it is now comes first; Bun's homedir() keeps the value from startup.
  const expanded = file.startsWith("~") ? path.join(process.env.HOME || homedir(), file.slice(1)) : file
  const absolute = path.resolve(expanded)
  // realpathSync fails on a path that doesn't exist; resolve its parent and keep the rest as written.
  try {
    return realpathSync(absolute)
  } catch {
    const parent = path.dirname(absolute)
    return parent === absolute ? absolute : path.join(real(parent), path.basename(absolute))
  }
}

function lexists(file: string) {
  // lstat sees a link that points nowhere, which existsSync does not.
  try {
    lstatSync(file)
    return true
  } catch {
    return false
  }
}
