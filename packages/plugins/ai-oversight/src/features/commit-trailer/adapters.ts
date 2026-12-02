import { randomUUID } from "crypto"
import { chmod, mkdir, rename, writeFile } from "fs/promises"
import path from "path"
import { gitHookNames, hookScript, hooksFolderName } from "./domain.js"

/**
 * Writes our hooks folder under the plugin's data folder and returns it. Only hooks that changed are written, each to
 * a new file renamed into place, so a git command running meanwhile never sees half a hook.
 */
export async function installGitHooks(directory: string) {
  const folder = path.join(directory, hooksFolderName)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await Promise.all(
    gitHookNames.map(async (name) => {
      const file = path.join(folder, name)
      const script = hookScript(name)
      const current = Bun.file(file)
      if ((await current.exists()) && (await current.text()) === script) return
      // Unique to this write: every copy of the plugin in OpenCode's process may be installing at once.
      const fresh = `${file}.${randomUUID()}.tmp`
      await writeFile(fresh, script, { mode: 0o755 })
      // writeFile's mode is narrowed by the umask.
      await chmod(fresh, 0o755)
      await rename(fresh, file)
    }),
  )
  return folder
}
