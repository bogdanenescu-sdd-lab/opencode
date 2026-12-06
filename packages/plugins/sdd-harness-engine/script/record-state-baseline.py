"""Records two gen-harness 1.14.2 outputs the port must match or continue:

    GEN_HARNESS=/path/to/gen-harness python3 script/record-state-baseline.py

  test/fixtures/state/gen-harness-ledger.jsonl   a ledger gen-harness wrote; the port appends to it and the chain stays intact
  test/fixtures/state/cost-report.txt            `harness status --cost` for the usage entries in cost-entries.json
"""
import json
import os
import shutil
import sys
import tempfile
from types import SimpleNamespace

sys.path.insert(0, os.environ["GEN_HARNESS"])
from genharness import costs  # noqa: E402
from genharness.state import State  # noqa: E402
from genharness.version import __version__  # noqa: E402

HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "state"))
assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"

folder = tempfile.mkdtemp()
state = State(folder)
state.log("run_started", None, model="local/qwen3.8-27b", profile="python-unittest")
state.log("attempt", "ABC-01", attempt=1, mode="implement", usage={"input_tokens": 1200, "output_tokens": 150})
state.log("task_done", "ABC-01", attempt=1, commit="0" * 40)
shutil.copy(state.ledger_path, os.path.join(HERE, "gen-harness-ledger.jsonl"))

with open(os.path.join(HERE, "cost-entries.json")) as fh:
    fixture = json.load(fh)
tasks = {tid: SimpleNamespace(kind=kind) for tid, kind in fixture["kinds"].items()}
with open(os.path.join(HERE, "cost-report.txt"), "w") as fh:
    fh.write(costs.report(fixture["entries"], tasks) + "\n")
print("recorded the ledger and the cost report")
