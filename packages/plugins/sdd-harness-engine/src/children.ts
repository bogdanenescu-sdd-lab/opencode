// The process groups a run has started: every gate command and every model attempt runs in a group of its own
// (execenv.runCommand, adapters/base.runProcess), so signalling the run's own process does not reach them. When a
// run is stopped (`/project-stop`, Ctrl-C), stopOnSignal() ends those groups before the run exits, so no attempt
// keeps spending and no gate keeps writing. The next run recovers the interrupted task, as after a crash.
//
// gen-harness had no such step: its dashboard's stop signalled the run's group only, and the model attempt, in a
// session of its own, ran on until its timeout (sdd-harness/findings.md 10).

const groups = new Set<number>()
// Set while a stop is under way, and for good once the run is exiting on a signal: the run is still going while it
// stops, and a gate that fails because it was stopped would lead it straight to the next command. That command is
// ended as soon as it starts.
let stopping = false
let exiting = false

/** Remembers a started group (its leader's pid) until `forget`. */
export function track(pid: number | undefined) {
  if (!pid) return
  groups.add(pid)
  if (stopping || exiting) send(pid, "SIGKILL")
}

export function forget(pid: number | undefined) {
  if (pid) groups.delete(pid)
}

export function running() {
  return [...groups]
}

/** SIGTERM to every group, again to any started meanwhile, then SIGKILL to what is left after `graceSeconds`. */
export async function stopAll(graceSeconds = 5) {
  stopping = true
  const deadline = Date.now() + graceSeconds * 1000
  for (;;) {
    const left = running().filter((pid) => send(pid, 0))
    if (left.length === 0) break
    if (Date.now() >= deadline) {
      for (const pid of left) send(pid, "SIGKILL")
      break
    }
    for (const pid of left) send(pid, "SIGTERM")
    await Bun.sleep(100)
  }
  stopping = false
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

/** On SIGTERM or SIGINT: end the started groups, then exit with 128 + the signal's number. Installed once. */
export function stopOnSignal() {
  if (installed) return
  installed = true
  for (const [signal, code] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ] as const)
    process.on(signal, () => {
      exiting = true
      console.error(`stopped (${signal}); ending ${running().length} running command(s); the task resumes on the next run`)
      void stopAll().finally(() => process.exit(code))
    })
}

let installed = false
