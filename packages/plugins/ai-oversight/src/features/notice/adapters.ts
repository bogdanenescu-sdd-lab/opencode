import { appendFile, chmod, mkdir } from "fs/promises"
import path from "path"
import { parseRecord, recordFileName, type Acknowledgement } from "./domain.js"

/** The acknowledgements recorded so far; none when the record does not exist yet. */
export async function readRecord(directory: string) {
  const file = Bun.file(path.join(directory, recordFileName))
  return (await file.exists()) ? parseRecord(await file.text()) : []
}

/**
 * Appends an acknowledgement. The record only grows, one JSON line each, readable by its owner only, since it names
 * the user and the computer.
 */
export async function appendRecord(directory: string, acknowledgement: Acknowledgement) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, recordFileName)
  await appendFile(file, `${JSON.stringify(acknowledgement)}\n`, { mode: 0o600 })
  // appendFile applies the mode only when it creates the file; a file created otherwise keeps its own.
  await chmod(file, 0o600)
  return file
}
