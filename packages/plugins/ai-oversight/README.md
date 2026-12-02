# AI oversight

Controls for the people who use OpenCode, under the EU AI Act. It is part of this fork's [EU compliance](../../../compliance/README.md) controls.

It does nothing until an administrator installs its settings.

It has two controls, each turned on by its own section of the settings:

- a [notice on AI use](#ai-use-notice) that each person acknowledges;
- a [trailer marking the commits](#ai-assisted-commits) OpenCode's agent makes.

## AI use notice

Organisations that deploy AI must make sure their staff understand it well enough to use it (AI literacy, Article 4), and must inform workers when they work with AI (Article 26(7)). The plugin shows each person a notice when they open OpenCode's terminal UI, asks them to acknowledge it, and records that they did.

- **When it shows:**
  - at start-up, until the person has acknowledged the current version;
  - on demand with `/ai-notice`, or "AI use notice" in the command palette.
- **Read first:** an "I understand" within two seconds of the notice opening is not taken, since the notice can open while someone is typing and Enter confirms it. They are asked to take a moment to read it.
- **Required (the default):** "Remind me" closes the notice for four seconds, then it comes back, until the person chooses "I understand". During those seconds they can press Ctrl+C to quit instead. Set `required` to `false` to let them close it; it then comes back at the next start until it is acknowledged.
- **What is recorded:** each acknowledgement appends a line to `acknowledgements.jsonl`:
  - when (UTC), the user name and the computer's name;
  - the notice's version and title.

  The file is in `ai-oversight` in OpenCode's data folder (`~/.local/share/opencode/ai-oversight`), or in the `directory` you set. It only grows, and only its owner can read it. Closing the notice is not recorded.

- **New versions:** changing the wording asks everyone again, because the version is derived from it. Set `version` to control that yourself, for example to fix a typo without asking again.

## AI-assisted commits

AI-generated content must be marked as such (Article 50(2)). With `commitTrailer` set, each commit OpenCode's agent makes carries a trailer naming OpenCode and the model:

```text
Add retry to the upload client

AI-Assisted: opencode anthropic/claude-sonnet-4
```

- **Which commits:** commits made by the commands OpenCode's agent runs with its shell tool, in any repository, including merges, reverts and amends. Commands a person runs themselves, such as `!` commands in the terminal UI, are not marked, and nor are commits made outside OpenCode.
- **Not replays:** commits git replays while a rebase, cherry-pick or `git am` is in progress keep their message, since they carry earlier work, often someone else's. That includes a commit the agent amends partway through an interactive rebase.
- **How:** for those commands only, the plugin points git at a hooks folder of its own (`git-hooks` in the plugin's data folder) through `GIT_CONFIG_*` environment variables. Each hook there first runs the repository's own hook of the same name, from `core.hooksPath` (husky and the like) or `.git/hooks`, and keeps its result, so a failing check still stops the commit. `prepare-commit-msg` then adds the trailer, also with `--no-verify`. A message written in an editor is marked by `commit-msg`, once it is written.
- **Once only:** a commit that already carries the same trailer, such as an amended one, doesn't get it again.
- **The model:** the one the agent's session last used. If the plugin started after the session's last request, the trailer says only `opencode`.
- **Git version:** git 2.31 or later. Older git ignores the variables, and the commit is made without the trailer.

## Turning it on

An administrator puts `ai-oversight.jsonc` next to OpenCode's system configuration, where the [EU profile](../../../compliance/eu-profile.jsonc) is installed:

| System  | Path                                                       |
| ------- | ---------------------------------------------------------- |
| macOS   | `/Library/Application Support/opencode/ai-oversight.jsonc` |
| Linux   | `/etc/opencode/ai-oversight.jsonc`                         |
| Windows | `%ProgramData%\opencode\ai-oversight.jsonc`                |

Start from the [template this fork ships](../../../compliance/ai-oversight.jsonc):

```jsonc
{
  "notice": {
    "title": "Using AI at Acme",
    "text": "OpenCode works with AI models. Review what it writes before you use it...",
    "policyUrl": "https://intranet.example/ai-policy",
    "required": true,
  },
  "commitTrailer": {},
}
```

| Setting             | Default                                  | Meaning                                                                                                                        |
| ------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `notice`            | none                                     | Without it, no notice is shown.                                                                                                |
| `notice.title`      | `Using AI in OpenCode`                   | The notice's title.                                                                                                            |
| `notice.text`       | A general notice                         | The wording.                                                                                                                   |
| `notice.policyUrl`  | none                                     | A link shown under the text.                                                                                                   |
| `notice.version`    | Derived from the title, text and link    | Changing it asks everyone again.                                                                                               |
| `notice.required`   | `true`                                   | Whether the notice keeps coming back until acknowledged.                                                                       |
| `commitTrailer`     | none                                     | Without it, commits are not marked.                                                                                            |
| `commitTrailer.key` | `AI-Assisted`                            | The trailer's name, for example `Assisted-by`.                                                                                 |
| `directory`         | `ai-oversight` in OpenCode's data folder | Where each user's acknowledgements are recorded. It must be each user's own folder, since only the record's owner can read it. |

The default wording says that model output can be wrong and must be reviewed, that the person stays responsible and approves actions, that what they share goes to the provider the organisation approved, and that AI-generated work is marked as the organisation requires.

A settings file that cannot be read is reported in the terminal UI and OpenCode's log, naming the problem, and no notice is shown and no commit marked: the plugin never shows wording nobody wrote. A record that cannot be read or written, for example in a folder another user owns, is reported in the terminal UI too.

To try it before deploying the system copy, name a settings file in `OPENCODE_AI_OVERSIGHT`.

## Limits

- **Notice in the terminal UI only:** the notice appears in OpenCode's terminal UI. The desktop app, `opencode run` and other clients don't show it.
- **Not a lock:** an acknowledgement is a record that a person was informed, not a technical lock. A required notice keeps coming back, but OpenCode's plugin interface cannot stop someone from using it.
- **Commits only through the agent's shell:** a commit is marked only when OpenCode's agent makes it with its shell tool on this computer. Files the agent wrote and a person commits later, commands on a remote machine, and other tools that write to git are not marked.
- **Commits on Windows:** not marked yet. The plugin logs a warning and leaves git alone until it is tested with Git for Windows.
- **Git sees a hooks folder:** in the agent's commands, `core.hooksPath` is set, so every hook point git reaches, such as `reference-transaction` or `post-index-change`, starts a small script. Tools that refuse to install when `core.hooksPath` is set, such as `pre-commit install`, refuse there too.
- **Settings changes:** changes to `commitTrailer` apply when OpenCode's service restarts.
- **Per computer:** acknowledgements are recorded on each person's computer. Collect them centrally if your organisation needs them in one place.

## Turn it off

Remove the settings file, or add `"-opencode.ai-oversight"` to `plugins` in the system configuration.
