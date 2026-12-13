/// <reference path="../gui/types.d.ts" />
import { expect, test } from "bun:test"
import type { Status, Summary, TurnRow } from "../src/rpc.js"

// gui/types.d.ts restates the RPC's answers as plain types for the desktop panel's JSDoc. Type checking this file
// fails when the two differ in either direction; at run time there is nothing to check.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

const matches: [Same<Status, LangfuseStatus>, Same<Summary, LangfuseSummary>, Same<TurnRow, LangfuseTurnRow>] = [
  true,
  true,
  true,
]

test("the desktop panel's RPC types match the contract", () => {
  expect(matches).toEqual([true, true, true])
})
