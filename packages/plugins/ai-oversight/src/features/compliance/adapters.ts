import { fingerprint } from "../../shared/compliance.js"
import { systemConfigFile } from "../../shared/settings.js"
import type { SystemConfig } from "./status.js"

/** OpenCode's system configuration, where `--eu-profile` installs the EU profile; undefined when there is none. */
export async function readSystemConfig(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): Promise<SystemConfig | undefined> {
  for (const name of ["opencode.jsonc", "opencode.json"]) {
    const path = systemConfigFile(env, platform, name)
    const sha256 = await fingerprint(path)
    if (sha256 === undefined) continue
    // The profile this fork ships starts by naming itself.
    const euProfile = (await Bun.file(path).text()).startsWith("// OpenCode EU profile (sdd)")
    return { path, sha256, euProfile }
  }
  return undefined
}
