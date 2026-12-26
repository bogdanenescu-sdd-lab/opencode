# Red skills

Adds the offensive security skills of [claude-red](https://github.com/SnailSploit/claude-red) to OpenCode: 79 skills for web, API, cloud, Active Directory, wireless, exploit development, red team operations and more. They are rewritten to work with any model, and each one becomes a command when the [`skills`](../skills) plugin is loaded: `/offensive-sqli`, `/offensive-k8s-attacks`, `/offensive-reporting`, and so on.

**Intended use:** authorised penetration tests and red team engagements, bug bounty programmes within their rules, CTFs, training labs and security research. Every skill starts with a reminder to work only on systems the user owns or is authorised to test, and to ask about scope when it is unclear.

## What changed from claude-red

[`script/sync.ts`](script/sync.ts) converts claude-red at the commit pinned in [`upstream.json`](upstream.json):

- **Model-agnostic wording.** The parts of claude-red's template addressed to Claude are removed: the `Instructions for Claude` heading becomes `Instructions`, and the `# SKILL:` title and metadata block go. Mentions of Claude that are facts, such as a tool's list of tested models, stay. The sync stops on any other mention of Claude, so it can't slip through.
- **Short list descriptions.** The model's skill list uses a one-line summary per skill from [`summaries.json`](summaries.json), so all 79 fit in the `skills` plugin's list budget next to other skills. claude-red's full description is kept in each skill's text.
- **Large skills split.** Four skills are 330–545 KB, more than most models' context:
  - `offensive-windows-boundaries`
  - `offensive-windows-mitigations`
  - `offensive-crash-analysis`
  - `offensive-basic-exploitation`

  Each becomes an index skill plus parts (`offensive-crash-analysis-part-3`, 41 parts in all) of at most about 15k tokens, cut at headings and never inside a code block. The index lists what each part covers. The model loads the part it needs, or you run `/<part-id>`. Parts are left out of the model's skill list.

- **Scope reminder.** A one-line reminder, described above, is added at the top of every skill.

[`NOTICE`](NOTICE) carries claude-red's MIT licence and the commit the skills come from. [`CHANGES.md`](CHANGES.md) lists what the last sync changed.

## Install

This fork's release includes it, turned on: [`install-sdd.sh` or `install-sdd.ps1`](../../../INSTALL-SDD.md) puts it in `~/.config/opencode/plugins/sdd-red-skills`. To turn it off there, add `"-opencode.red-skills"` to `plugins` in your config, or set the `enabled` option to `false`.

For local development, add the directory to `plugins` in the project's `opencode.jsonc`:

```jsonc
{
  "plugins": [{ "package": "./packages/plugins/red-skills" }],
}
```

## Options

```jsonc
{
  "plugins": [
    {
      "package": "./packages/plugins/red-skills",
      "options": { "categories": ["web", "api", "auth"], "exclude": ["offensive-keylogger-arch"] },
    },
  ],
}
```

| Option       | Effect                                                                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`    | `false` adds no skills. On by default.                                                                                                                                                                                                                                                                              |
| `categories` | Only skills in these categories: `active-directory`, `ai`, `api`, `auth`, `cicd`, `cloud`, `container`, `crypto`, `exploit-dev`, `forensics`, `fuzzing`, `infrastructure`, `iot`, `mobile`, `network`, `post-exploitation`, `privesc`, `recon`, `social-engineering`, `supply-chain`, `utility`, `web`, `wireless`. |
| `exclude`    | Skill IDs to leave out. Leaving out a split skill leaves out its parts.                                                                                                                                                                                                                                             |

An unknown option turns the plugin off with a warning. An unknown skill ID or category is reported and ignored. A skill with the same ID in `.opencode/skills`, `.claude/skills` or `.agents/skills` replaces the plugin's.

## Updating from claude-red

1. Set `commit` (and `committed`) in `upstream.json` to the claude-red commit you want.
2. Run `bun run sync` (or `bun script/sync.ts --from <dir>` to convert an already unpacked copy offline). Without `--from` it downloads that commit as a tarball, unpacks it into a temporary folder, runs nothing from it, and rewrites `src/skills`, `src/catalog.ts`, `NOTICE` and `CHANGES.md`.
3. If it stops:
   - for a new skill, add its summary to `summaries.json`;
   - for a new way of mentioning Claude, rewrite it in `neutral()` or list it in `FACTUAL_MENTIONS` in `script/sync.ts`.
4. Run `bun test`, review the diff and `CHANGES.md`, and open a merge request.
5. The pipeline's secrets job (gitleaks) flags sample keys in the skills' examples, such as the `Sec-WebSocket-Key` values in WebSocket handshakes. Review each finding. Only a sample that is not a secret goes in [`.gitlab/gitleaksignore`](../../../.gitlab/gitleaksignore), and only with the maintainer's agreement.

Running the sync again at the same commit changes nothing.

## Development

```sh
bun test
bun typecheck
bun run typecheck:tsc
```
