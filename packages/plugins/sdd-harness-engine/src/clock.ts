// Time and notification ports, injectable so retry and polling logic is testable without waiting. Every wait of the
// engine (environment, provider, CI polling) goes through one Clock. Ported from gen-harness clock.py.

import { runCommand } from "./execenv.js"

export interface Clock {
  now(): number
  sleep(seconds: number): Promise<void>
}

export const realClock: Clock = {
  now: () => performance.now() / 1000,
  sleep: (seconds) => Bun.sleep(seconds * 1000),
}

/**
 * Runs `notify_command` with HARNESS_EVENT and HARNESS_MESSAGE in its environment; silent when unset. The command is
 * the operator's own, so it sees the runner's full environment (a webhook address, for example).
 */
export class Notifier {
  constructor(
    readonly root: string,
    readonly command = "",
  ) {}

  async send(event: string, message: string) {
    if (!this.command) return
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
    await runCommand(this.command, this.root, 60, { ...env, HARNESS_EVENT: event, HARNESS_MESSAGE: message })
  }
}
