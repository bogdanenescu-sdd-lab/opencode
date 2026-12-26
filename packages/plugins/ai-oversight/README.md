# AI oversight

Controls for the people who use OpenCode, under the EU AI Act. It is part of this fork's [EU compliance](../../../compliance/README.md) controls.

Its controls do nothing until an administrator installs its settings. The [`/compliance` report](#compliance-report) works whenever the plugin is installed.

It has three controls, each turned on by its own section of the settings:

- a [notice on AI use](#ai-use-notice) that each person acknowledges;
- [approval of high-impact actions](#high-impact-actions) by a person, every time;
- a [trailer marking the commits](#ai-assisted-commits) OpenCode's agent makes.

It adds two commands to the terminal UI, both also in the command palette under Help:

| Command       | Palette entry       | What it does                                                                                 |
| ------------- | ------------------- | -------------------------------------------------------------------------------------------- |
| `/ai-notice`  | "AI use notice"     | Shows the notice and lets the person acknowledge it. Says so when no notice is set.          |
| `/compliance` | "Compliance report" | Shows the state of every EU compliance control and the models offered, and exports evidence. |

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

## High-impact actions

People who oversee an AI system must be able to stop it before it acts (human oversight, Article 14). With `highImpact` set, a person approves each high-impact action the agent takes, every time, whatever OpenCode's permissions allow:

- **Asked every time:** an action OpenCode would allow, through a project's `"permission": "allow"` or a saved "Always allow", shows OpenCode's usual approval prompt instead. "Always allow" can still be chosen, but it doesn't stop the next prompt. The prompt doesn't say why it was asked.
- **Refused where nobody can answer:**
  - `opencode run` without `--auto` rejects the request, as it rejects every prompt;
  - an automation can't be given a high-impact action. OpenCode asks once, when an automation is created, and its runs then reuse that approval with nobody present, also on every later run of a repeating one. So the plugin refuses the creation, whether the automation runs a shell command or code calling a tool;
  - an automation's code is refused outright as a backstop, should a high-impact call reach it anyway, since OpenCode would otherwise settle the request with the grants given at creation.

  Both were tested with live automations. Automation code can't use the shell, edit or write tools at all, only MCP tools and tools plugins add, so the default shell rules never apply to it; add rules for the tools that matter, as shown below.

- **Only tightens:** an action OpenCode denies stays denied, and actions no rule matches are left to OpenCode's permissions.
- **What is high-impact:** by default, shell commands that:
  - publish work: `git push`, `npm`/`pnpm`/`yarn`/`bun publish`, `cargo publish`, `twine upload`, `gem push`, `docker push`, `gh pr merge` and `gh release create`;
  - change shared infrastructure: `terraform`/`tofu apply` and `destroy`, `pulumi up` and `destroy`, `kubectl apply` and `delete`, and `helm install`, `upgrade` and `uninstall`;
  - act as an administrator: `sudo`;
  - delete work for good: `git reset --hard`, `git clean`, and recursive `rm` written as `rm -r…`, `rm -R…`, `rm -fr…`, `rm -fR…`, `rm -f -r`, `rm -f -R` or `rm --recursive`. Other spellings, such as `rm -vrf`, are not caught.

  A command counts also when variables are set before it, as in `CI=1 git push`, and when it is one command of a list, as in `cd app && git push`.

  Set `highImpact.rules` to replace that list. Each rule names an action and a pattern, in the syntax of OpenCode's `permission` configuration: `*` matches anything, and a trailing ` *` also matches the bare command. For example, `{ "action": "edit", "resource": ".github/workflows/*" }` makes every change to the project's CI workflows need approval: files in the project are named relative to it, and files outside it by their full path. An MCP tool's action is its server and tool name joined by `_`, and its pattern is `*`: `{ "action": "ops_deploy", "resource": "*" }` covers the `deploy` tool of the MCP server named `ops`.

## AI-assisted commits

AI-generated content must be marked as such (Article 50(2)). With `commitTrailer` set, each commit OpenCode's agent makes carries a trailer naming OpenCode and the model:

```text
Add retry to the upload client

AI-Assisted: opencode example/model-1
```

- **Which commits:** commits made by the commands OpenCode's agent runs with its shell tool, in any repository, including merges, reverts and amends. Commands a person runs themselves, such as `!` commands in the terminal UI, are not marked, and nor are commits made outside OpenCode.
- **Not replays:** commits git replays while a rebase, cherry-pick or `git am` is in progress keep their message, since they carry earlier work, often someone else's. That includes a commit the agent amends partway through an interactive rebase.
- **How:** for those commands only, the plugin points git at a hooks folder of its own (`git-hooks` in the plugin's data folder) through `GIT_CONFIG_*` environment variables. Each hook there first runs the repository's own hook of the same name, from `core.hooksPath` (husky and the like) or `.git/hooks`, and keeps its result, so a failing check still stops the commit. `prepare-commit-msg` then adds the trailer, also with `--no-verify`. A message written in an editor is marked by `commit-msg`, once it is written.
- **Once only:** a commit that already carries the same trailer, such as an amended one, doesn't get it again.
- **The model:** the one the agent's session last used. If the plugin started after the session's last request, the trailer says only `opencode`.
- **Git version:** git 2.31 or later. Older git ignores the variables, and the commit is made without the trailer.

## Compliance report

`/compliance` in the terminal UI, or "Compliance report" in the command palette, shows the state of each of this fork's EU compliance controls: EU residency, data protection, the audit trail, AI oversight and Langfuse tracing. It also shows the models OpenCode offers, with where each is processed. Choose a control to see its details, "Models offered" for the model list, or "Export evidence..." to write the evidence to a new folder, `~/Downloads` by default.

- **Where the facts come from:** each control's plugin reports its own state, from the settings in force and what it does as it runs. A control's state is one of:
  - `on`, `off`, or `invalid` (its settings couldn't be read, with what applies instead);
  - `not installed, or not loaded yet` (OpenCode lists a plugin once it has loaded), `failed to load`, or `did not answer`. These are never reported as off. Run the report again a few seconds after OpenCode starts.
- **The system configuration:** the AI oversight entry also says whether OpenCode's system configuration (`opencode.jsonc` or `opencode.json`) is installed, whether it is this fork's EU profile, recognised by the line the shipped profile starts with, and its SHA-256. The DPIA inputs flag a missing one.
- **Models offered:** the models OpenCode offers in this project, each joined to where the EU residency control says its provider processes:
  - the host of a local or self-hosted server;
  - the AWS region, Google Cloud location or Azure region it checked;
  - for a provider the organisation vouches for (`trusted`), "not checked by the plugin; see the evidence".

  A model whose provider is not in the policy, such as one from a user's own config, is flagged.

- **The evidence folder** (`opencode-compliance-<time>`, readable by its owner only):
  - `system-description.md`: the controls, their settings files with a SHA-256 of each, what each does, the models offered, and the measures in force;
  - `record-of-processing.md`: inputs to the record of processing under GDPR Article 30, covering recipients, where they process, retention and security measures;
  - `dpia-inputs.md`: points a data protection impact assessment should weigh, drawn from the controls' states, and the measures in place;
  - `controls.json`: everything above, as data.

  What only the organisation knows, such as the controller, the DPO, purposes and the lawful basis, is left as "To be completed by the controller". The files state facts about the set-up; they don't say it is compliant.

- **Not included:** secrets and content. Endpoints appear as hosts only, without credentials or query. The files do include folder paths, which can name the user, and whether the person making the report acknowledged the AI use notice, but not the acknowledgement record itself.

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
  "highImpact": {},
  "commitTrailer": {},
}
```

| Setting             | Default                                                  | Meaning                                                                                                                        |
| ------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `notice`            | none                                                     | Without it, no notice is shown.                                                                                                |
| `notice.title`      | `Using AI in OpenCode`                                   | The notice's title.                                                                                                            |
| `notice.text`       | A general notice                                         | The wording.                                                                                                                   |
| `notice.policyUrl`  | none                                                     | A link shown under the text.                                                                                                   |
| `notice.version`    | Derived from the title, text and link                    | Changing it asks everyone again.                                                                                               |
| `notice.required`   | `true`                                                   | Whether the notice keeps coming back until acknowledged.                                                                       |
| `highImpact`        | none                                                     | Without it, high-impact actions are left to OpenCode's permissions.                                                            |
| `highImpact.rules`  | Publishing, infrastructure, `sudo` and recursive deletes | The actions a person approves every time, as `{ "action", "resource" }` patterns.                                              |
| `commitTrailer`     | none                                                     | Without it, commits are not marked.                                                                                            |
| `commitTrailer.key` | `AI-Assisted`                                            | The trailer's name, for example `Assisted-by`: letters, digits and hyphens, starting with a letter or digit.                   |
| `directory`         | `ai-oversight` in OpenCode's data folder                 | Where each user's acknowledgements are recorded. It must be each user's own folder, since only the record's owner can read it. |

The default wording says that model output can be wrong and must be reviewed, that the person stays responsible and approves actions, that what they share goes to the provider the organisation approved, and that AI-generated work is marked as the organisation requires.

A settings file that cannot be read, including one with a key not listed above, is reported in the terminal UI and OpenCode's log, naming the problem. Then no notice is shown, no action needs approval and no commit is marked, and `/compliance` shows AI oversight as `invalid`: the plugin never shows wording nobody wrote. A record that cannot be read or written, for example in a folder another user owns, is reported in the terminal UI too.

To try it before deploying the system copy, name a settings file in `OPENCODE_AI_OVERSIGHT`.

## Limits

- **The report covers one project:** controls report for the project the terminal UI is open in. The egress figures cover the last 30 days.
- **Notice in the terminal UI only:** the notice appears in OpenCode's terminal UI. The desktop app, `opencode run` and other clients don't show it.
- **Not a lock:** an acknowledgement is a record that a person was informed, not a technical lock. A required notice keeps coming back, but OpenCode's plugin interface cannot stop someone from using it.
- **Unattended runs that approve everything:** `opencode run --auto` (and `--yolo` or `--dangerously-skip-permissions`) approves every prompt itself, high-impact ones included. OpenCode's server cannot tell that approval from a person's, so the plugin cannot refuse it. Keep those options out of unattended jobs; making the server aware of them is a proposal for OpenCode.
- **Patterns match the command as written:** a high-impact action reached another way, such as a script (`./deploy.sh`), an alias, or `git -C repo push`, is not recognised by the default rules. Add rules for your own scripts and tools.
- **Only once loaded:** like every OpenCode plugin, it acts once it has loaded, which happens in the background after the service starts. In testing it was in place before the first request, even right after a restart, but OpenCode doesn't promise that.
- **POSIX commands:** the default rules name POSIX commands. PowerShell's `Remove-Item -Recurse` and the like need rules of their own.
- **Automations are recognised by OpenCode's markers:** the plugin recognises the approval asked when an automation is created by the `unattended` mark OpenCode puts on it, and an automation's code by the message ID OpenCode gives it (`msg_aut_…`). If OpenCode changes either, those requests would be asked instead of refused, and the automation would run with the approval it was given.
- **Automations made before:** an automation created before the plugin was set up, or before a rule was added, keeps the approval it was given. Review existing automations, and pause or delete those that do high-impact work.
- **Commits only through the agent's shell:** a commit is marked only when OpenCode's agent makes it with its shell tool on this computer. Files the agent wrote and a person commits later, commands on a remote machine, and other tools that write to git are not marked.
- **Commits on Windows:** not marked yet. The plugin logs a warning and leaves git alone until it is tested with Git for Windows.
- **Git sees a hooks folder:** in the agent's commands, `core.hooksPath` is set, so every hook point git reaches, such as `reference-transaction` or `post-index-change`, starts a small script. Tools that refuse to install when `core.hooksPath` is set, such as `pre-commit install`, refuse there too.
- **Settings changes:** changes to `highImpact` and `commitTrailer` apply when OpenCode's service restarts.
- **Per computer:** acknowledgements are recorded on each person's computer. Collect them centrally if your organisation needs them in one place.

## Turn it off

Remove the settings file, or add `"-opencode.ai-oversight"` to `plugins` in the system configuration.
