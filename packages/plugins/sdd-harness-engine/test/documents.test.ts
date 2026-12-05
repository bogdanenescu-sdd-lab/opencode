import { describe, expect, test } from "bun:test"
import path from "node:path"
import * as format from "../src/docformat.js"
import { classify } from "../src/layout.js"
import { overlap } from "../src/rules.js"
import { anchors, extractSection, statusOf } from "../src/trace.js"

// Every call gen-harness 1.14.2's own tests make to these functions, with its result
// (script/record-document-samples.py). The port must return the same for each.
const SAMPLES: { fn: string; args: unknown[]; result: unknown }[] = await Bun.file(
  path.join(import.meta.dir, "fixtures", "documents", "samples.json"),
).json()

const PORTED: Record<string, (...args: never[]) => unknown> = {
  "docformat.check_requirements": format.checkRequirements,
  "docformat.check_spec": format.checkSpec,
  "docformat.check_adr": format.checkAdr,
  "docformat.check_assessment": format.checkAssessment,
  "docformat.check_stage_contract": format.checkStageContract,
  "docformat.check_submission": format.checkSubmission,
  "docformat.check_rule_topic": format.checkRuleTopic,
  "docformat.adr_status": format.adrStatus,
  "docformat.front_matter": format.frontMatter,
  "docformat.sections": format.sections,
  "docformat.fields": format.fields,
  "docformat.items": format.items,
  "trace.extract_section": extractSection,
  "trace.status_of": statusOf,
  "trace.anchors": anchors,
  "rules._overlap": overlap,
  "layout.classify": classify,
}

describe("document samples recorded from gen-harness 1.14.2", () => {
  test("every recorded function has a port", () => {
    expect([...new Set(SAMPLES.map((sample) => sample.fn))].filter((fn) => !(fn in PORTED))).toEqual([])
  })

  test.each(SAMPLES.map((sample, index) => [`${index} ${sample.fn}`, sample] as const))("%s", (_, sample) => {
    const fn = PORTED[sample.fn] as (...args: unknown[]) => unknown
    expect(JSON.parse(JSON.stringify(fn(...sample.args) ?? null))).toEqual(sample.result)
  })
})
