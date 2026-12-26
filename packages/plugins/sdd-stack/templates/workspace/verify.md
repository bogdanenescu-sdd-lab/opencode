# Stage 5 - Verify

**Inputs:** the built branch.
**Process:** `verify` tasks in the backlog run the phase or release gates (full test suite, scans, traceability) without
a model, in an isolated checkout.
**Outputs:** `output/<TASK>.json` - the committed evidence of every accepted task and phase gate (gates, model,
contract and configuration hashes); a tag per passed phase gate; `.harness/state/blocked/<ID>.md` for a failed one.
