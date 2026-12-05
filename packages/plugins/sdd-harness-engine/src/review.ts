// What people approve. Ported from gen-harness review.py; this part is the approval of the rules, the documents
// and the backlog follow in HX-10.

import { changes, lockPath, lockText } from "./governance.js"
import { clean, commitChanges } from "./planning.js"
import type { State } from "./state.js"

/** Records a person's approval of the rules as they are now: the lock file, one commit, one ledger entry. */
export async function approveRules(root: string, cfg: Record<string, unknown>, state: State, author: string, busy = false) {
  const name = clean(author, "author")
  const pending = changes(root, cfg)
  if (pending.length === 0) return { approved: [], queued: false }
  const [commit, queued] = await commitChanges(
    root,
    cfg,
    `Approve rules (${pending.length} change(s))\n\nApproved-by: ${name}`,
    { [lockPath(cfg)]: lockText(root, cfg, name) },
    busy,
  )
  state.log("rules_approved", null, { by: name, changes: pending.slice(0, 50), commit, queued })
  return { approved: pending, queued }
}
