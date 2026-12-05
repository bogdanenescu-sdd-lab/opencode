# Stage 1 - Requirements

**Inputs:** stakeholder documents, interviews, regulations (put copies in `input/`).
**Process:** `sdd-harness stage requirements` (or a person) writes `output/requirements.md`: `Status: draft` on the first
line, then one requirement per `##` heading ending in `{#req-id}`, in the stakeholders' words, each testable.
**Outputs:** `output/requirements.md`.
**Check:** every section has an id; ids are unique.
**Hand-off:** a person reviews it and sets `Status: approved`; stage 2 reads `output/`.
