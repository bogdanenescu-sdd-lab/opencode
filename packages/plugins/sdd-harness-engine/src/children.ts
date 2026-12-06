// The process groups a run has started: every gate command and every model attempt runs in a group of its own
// (execenv.runCommand, adapters/base.runProcess), so signalling the run's own process does not reach them. When a
// run is stopped (`/project-stop`, Ctrl-C), stopOnSignal() ends those groups before the run exits, so no attempt
// keeps spending and no gate keeps writing. The next run recovers the interrupted task, as after a crash.
//
// gen-harness had no such step: its dashboard's stop signalled the run's group only, and the model attempt, in a
// session of its own, ran on until its timeout (sdd-harness/findings.md 10).

const groups = new Set<number>()

/** Remembers a started group (its leader's pid) until `forget`. */
export function track(pid: number | undefined) {
  if (pid) groups.add(pid)
}

export function forget(pid: number | undefined) {
  if (pid) groups.delete(pid)
}

export function running() {
  return [...groups]
}

/**
 * SIGTERM to every group, then SIGKILL to what is left after `graceSeconds`. Synchronous on purpose: while it waits,
 * the run gets no turn, so it neither records the ended command as a failed attempt nor starts the next one.
 */
export function stopAll(graceSeconds = 5) {
  const alive = running().filter((pid) => send(pid, "SIGTERM"))
  const deadline = Date.now() + graceSeconds * 1000
  while (alive.some((pid) => send(pid, 0)) && Date.now() < deadline) Bun.sleepSync(50)
  for (const pid of alive) send(pid, "SIGKILL")
}

/** Sends a signal to a process group; false when the group is gone, which is the outcome wanted. */
function send(pid: number, signal: NodeJS.Signals | 0) {
  try {
    process.kill(-pid, signal)
    return true
  } catch {
    return false
  }
}

/**
 * On SIGTERM or SIGINT: end the started groups, then exit with 128 + the signal's number, all before the run gets
 * another turn. The interrupted attempt is not recorded; the next run recovers the task, as after a crash.
 */
export function stopOnSignal() {
  if (installed) return
  installed = true
  for (const [signal, code] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ] as const)
    process.on(signal, () => {
      console.error(`stopped (${signal}); ending ${running().length} running command(s); the task resumes on the next run`)
      stopAll()
      process.exit(code)
    })
}

let installed = false
