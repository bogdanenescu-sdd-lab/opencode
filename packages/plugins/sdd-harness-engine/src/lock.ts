// File locks with the system's flock(2), as gen-harness takes them: the kernel releases a lock when its process
// ends, so a crashed runner never leaves the project locked. Bun has no flock of its own, so it is called through
// Bun's built-in FFI.

import { dlopen, FFIType } from "bun:ffi"
import { closeSync, constants, ftruncateSync, openSync, writeSync } from "node:fs"

const LOCK_EX = 2
const LOCK_NB = 4
const LOCK_UN = 8

const libc = dlopen(process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6", {
  flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
})

/** Runs `work` while holding an exclusive lock on `file` (waiting for it), and releases it afterwards. */
export function withLock<T>(file: string, work: () => T): T {
  const fd = openSync(file, "w")
  libc.symbols.flock(fd, LOCK_EX)
  try {
    return work()
  } finally {
    libc.symbols.flock(fd, LOCK_UN)
    closeSync(fd)
  }
}

/**
 * An exclusive lock held until unlock() or the end of the process, with `content` written into the file once it is
 * held; undefined when another process holds it. The file is opened without emptying it: gen-harness opened it for
 * writing first, so a runner that was refused erased the holder's process id (sdd-harness/findings.md).
 */
export function tryLock(file: string, content: string) {
  const fd = openSync(file, constants.O_RDWR | constants.O_CREAT)
  if (libc.symbols.flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    closeSync(fd)
    return undefined
  }
  ftruncateSync(fd, 0)
  writeSync(fd, content, 0)
  return fd
}

export function unlock(fd: number) {
  libc.symbols.flock(fd, LOCK_UN)
  closeSync(fd)
}
