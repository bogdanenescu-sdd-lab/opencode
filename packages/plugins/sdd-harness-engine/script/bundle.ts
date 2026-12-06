#!/usr/bin/env bun
// Lays out the harness as a release ships it (HX-16): the engine and every stack package, each with what its
// package.json publishes (`files`, plus package.json and README), side by side, so the engine finds the stacks next to
// itself. The release job packs the folder into opencode-harness.tar.gz/.zip; the installers unpack it and run
// `BUN_BE_BUN=1 opencode <folder>/sdd-harness-engine/src/cli.ts`.
//
//   bun script/bundle.ts OUT_DIR

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import path from "node:path"

const out = process.argv[2]
if (!out) {
  console.error("usage: bun script/bundle.ts OUT_DIR")
  process.exit(2)
}
const plugins = path.join(import.meta.dir, "..", "..")
const packages = ["sdd-harness-engine", ...readdirSync(plugins).filter((name) => name.startsWith("sdd-stack-")).sort()]
rmSync(out, { recursive: true, force: true })
for (const name of packages) {
  const source = path.join(plugins, name)
  const manifest = (await Bun.file(path.join(source, "package.json")).json()) as { files?: string[] }
  for (const item of ["package.json", "README.md", ...(manifest.files ?? [])]) {
    if (!existsSync(path.join(source, item))) continue
    mkdirSync(path.dirname(path.join(out, name, item)), { recursive: true })
    // Tests stay in the repository.
    cpSync(path.join(source, item), path.join(out, name, item), { recursive: true, filter: (file) => !/\.test\.tsx?$/.test(file) })
  }
}
console.log(`${packages.length} packages in ${out}: ${packages.join(", ")}`)
