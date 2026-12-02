/** The model a Session's requests use, as `provider/model`. */
export interface ModelRef {
  readonly providerID: string
  readonly id: string
}

/** The trailer added to a commit OpenCode's agent makes, naming OpenCode and, when known, the model. */
export function trailerLine(key: string, model: ModelRef | undefined) {
  return model === undefined ? `${key}: opencode` : `${key}: opencode ${model.providerID}/${model.id}`
}

export const hooksFolderName = "git-hooks"

/** Every hook git runs from a hooks folder (`man githooks`), so pointing git at ours keeps the repository's running. */
export const gitHookNames = [
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "pre-receive",
  "update",
  "proc-receive",
  "post-receive",
  "post-update",
  "reference-transaction",
  "push-to-checkout",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "fsmonitor-watchman",
  "post-index-change",
] as const

/** The environment entries that hand the trailer, and the command's own config count, to the hooks. */
export const trailerVariable = "OPENCODE_AI_ASSISTED_TRAILER"
export const countVariable = "OPENCODE_AI_OVERSIGHT_GIT_CONFIG_COUNT"

/**
 * A hook in our folder. It runs the repository's own hook of that name, found as git finds it without our folder, and
 * keeps its exit status. The message hooks then add the trailer: `prepare-commit-msg` for a message given on the
 * command line, since `--no-verify` skips `commit-msg`, and `commit-msg` for one written in an editor, once it is
 * written. An identical trailer is never added twice, so amending a marked commit keeps one. Commits git replays while
 * a rebase, cherry-pick or `git am` is in progress keep their message: they are someone's earlier work, not new.
 */
export function hookScript(name: (typeof gitHookNames)[number]) {
  const message = name === "prepare-commit-msg" || name === "commit-msg"
  const own = [
    "#!/bin/sh",
    "# Installed by OpenCode's ai-oversight plugin, which points git at this folder for the commands OpenCode's agent",
    `# runs. It runs the repository's own ${name} hook${message ? ", then marks the commit as AI-assisted" : ""}.`,
    `if [ -n "$${countVariable}" ]; then GIT_CONFIG_COUNT=$${countVariable}; export GIT_CONFIG_COUNT; else unset GIT_CONFIG_COUNT; fi`,
    `hook="$(git rev-parse --git-path hooks)/${name}"`,
  ]
  if (!message) return [...own, '[ -f "$hook" ] && [ -x "$hook" ] || exit 0', 'exec "$hook" "$@"', ""].join("\n")
  return [
    ...own,
    'if [ -f "$hook" ] && [ -x "$hook" ]; then "$hook" "$@" || exit $?; fi',
    'dir="$(git rev-parse --git-dir)"',
    '[ -e "$dir/CHERRY_PICK_HEAD" ] || [ -d "$dir/rebase-merge" ] || [ -d "$dir/rebase-apply" ] && exit 0',
    // Without a source the message is still to be written in an editor; commit-msg marks it once it is.
    ...(name === "prepare-commit-msg" ? ['[ -n "$2" ] || exit 0'] : []),
    `[ -n "$${trailerVariable}" ] || exit 0`,
    `exec git interpret-trailers --in-place --if-exists addIfDifferent --if-missing add --trailer "$${trailerVariable}" "$1"`,
    "",
  ].join("\n")
}

/**
 * Takes out of an environment the entries {@link gitEnvironment} added, restoring it as it was, for a process started
 * from a command that had them, such as OpenCode started from an agent's shell.
 */
export function restoreGitEnvironment(env: Record<string, string | undefined>) {
  if (env[trailerVariable] === undefined) return
  const own = env[countVariable]
  if (own) env.GIT_CONFIG_COUNT = own
  else delete env.GIT_CONFIG_COUNT
  delete env[trailerVariable]
  delete env[countVariable]
}

/**
 * The environment entries that make git run our hooks and hand them the trailer, through `GIT_CONFIG_*` (git 2.31 or
 * later). Configuration the command already passes that way is kept. Undefined when that configuration is malformed,
 * since git refuses to run with it anyway, or when the command already runs our hooks, such as one started from an
 * agent's command: pointing them at each other would make them run themselves forever.
 */
export function gitEnvironment(env: Readonly<Record<string, string | undefined>>, hooks: string, trailer: string) {
  if (env[trailerVariable] !== undefined) return undefined
  const own = env.GIT_CONFIG_COUNT?.trim() ?? ""
  if (own !== "" && !/^\d+$/.test(own)) return undefined
  const index = own === "" ? 0 : Number(own)
  return {
    GIT_CONFIG_COUNT: String(index + 1),
    [`GIT_CONFIG_KEY_${index}`]: "core.hooksPath",
    // Forward slashes, which git accepts on every system, Windows included.
    [`GIT_CONFIG_VALUE_${index}`]: hooks.replaceAll("\\", "/"),
    [countVariable]: own,
    [trailerVariable]: trailer,
  }
}
