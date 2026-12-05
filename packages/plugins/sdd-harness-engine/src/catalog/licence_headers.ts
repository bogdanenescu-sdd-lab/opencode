// Gate `licence`: changed source files start with the configured header. Ported from gen-harness
// catalog/licence_headers.py. catalog.licence: {header: "SPDX-License-Identifier: Apache-2.0", extensions: [py, java], lines: 5}

import path from "node:path"
import { GateResult, type GateContext } from "../gates.js"
import { fileLines, isFile, readText, settings, strings } from "./common.js"

export function gate(context: GateContext) {
  const cfg = settings(context.cfg, "licence")
  const header = cfg.header ? String(cfg.header) : ""
  const extensions = strings(cfg.extensions).map((extension) => `.${extension.replace(/^\.+/, "")}`)
  if (!header || extensions.length === 0) return new GateResult("licence", false, "catalog.licence.header and catalog.licence.extensions are not configured")
  const lines = Math.trunc(Number(cfg.lines ?? 5))
  const bad = context.changed.filter((rel) => {
    const file = path.join(context.root, rel)
    if (!extensions.some((extension) => rel.endsWith(extension)) || !isFile(file)) return false
    return !fileLines(readText(file)).slice(0, Math.max(lines, 0)).join("").includes(header)
  })
  return new GateResult("licence", bad.length === 0, bad.length > 0 ? "licence header missing" : "licence headers ok", bad.join("\n"))
}

export const GATES = { licence: gate }
