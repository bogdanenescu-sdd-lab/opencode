# Stage 2 - Specifications

**Inputs:** `../01_requirements/output/`.
**Process:** `sdd-harness stage specs` (or a person) turns each requirement into testable behaviour. Each file starts with
`Status: draft`; each section is a `##` heading ending in `{#anchor}` and mentions the requirement ids it covers.
Backlog tasks point at these anchors (`spec: [02_specs/output/file.md#anchor]`).
**Outputs:** `output/*.md`.
**Check:** every requirement is mentioned by a specification (`sdd-harness validate`).
**Hand-off:** a person sets `Status: approved`. With `trace.require_approved`, tasks citing a draft do not run. A
section edited after its task was accepted marks that task stale (`sdd-harness status`).
