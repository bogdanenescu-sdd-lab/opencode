import type { Policy } from "../../shared/policy.js"

export interface Hidden {
  readonly providerID: string
  readonly reason: string
}

/**
 * Which providers the policy allows. A provider it does not name is hidden: the policy lists what an organisation
 * approved, so anything new, such as one a plugin adds later, stays out until someone approves it.
 */
export function evaluate(policy: Policy, providerIDs: readonly string[]) {
  const hidden: Hidden[] = providerIDs
    .filter((providerID) => policy.providers[providerID] === undefined)
    .map((providerID) => ({ providerID, reason: "not in the EU residency policy" }))
  return { hidden }
}

/** One line per hidden provider, for the log. */
export function describe(hidden: readonly Hidden[]) {
  return hidden.map((item) => `${item.providerID}: ${item.reason}`).join("; ")
}
