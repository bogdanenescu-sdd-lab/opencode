"""Records gen-harness 1.14.2's contracts for the golden project of its tests/test_contracts.py.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-contract-baseline.py

The project is built the way gen-harness's test builds it and stored as test/fixtures/contracts/project, pointed at
the stored python-unittest profile and an OpenCode model (neither changes a contract). The contracts of every mode,
and the identity, are then rendered from that stored copy into test/fixtures/contracts/golden/, and must equal
gen-harness's own golden files: so both engines read the same project and are held to gen-harness's reference.
"""
import os
import shutil
import sys

ENGINE = os.environ["GEN_HARNESS"]
sys.path.insert(0, ENGINE)
sys.path.insert(0, os.path.join(ENGINE, "tests"))
import test_contracts  # noqa: E402
from helpers import make_project  # noqa: E402
from genharness import backlog, config  # noqa: E402
from genharness.context import ContextBuilder  # noqa: E402
from genharness.version import __version__  # noqa: E402

assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "contracts"))
PROJECT, GOLDEN = os.path.join(HERE, "project"), os.path.join(HERE, "golden")
MODES = ("implement", "fix", "diagnose", "split", "test-first")
EXTRAS = {"verify": "- `python3 -m unittest`", "failure": "Gate `tests` failed: 1 test failed",
          "history": "attempt 1 (implement): tests - 1 failed"}

built = make_project(test_contracts.BACKLOG, {}, files={
    "02_specs/output/calc.md": "# Calc\n\n## Add {#add}\nadd returns the sum.\n\n## Other {#other}\nnot included\n",
    "_reference/rules.md": "1. Keep functions small.\n2. Test every behaviour.\n"},
    overrides={"project": {"name": "Demo", "base_package": "demo", "reference_slice": "src/example.py"}})
shutil.rmtree(PROJECT, ignore_errors=True)
shutil.copytree(built, PROJECT, ignore=shutil.ignore_patterns(".git", "fixtures", "rules.lock"))
path = os.path.join(PROJECT, ".harness", "project.yaml")
text = open(path).read()
assert "profile: python-unittest\n" in text and "adapter: claude-code\n" in text, "the project template changed"
text = text.replace("profile: python-unittest\n", "profile: ../../config/_profiles/python-unittest.yaml\n")
text = text.replace("adapter: claude-code\n  name: claude-sonnet-5-5\n", "adapter: opencode\n  name: local/qwen3.8-27b\n")
open(path, "w").write(text)

os.chdir(PROJECT)
cfg = config.load_config(PROJECT)
builder = ContextBuilder(PROJECT, cfg)
task = backlog.load(PROJECT, cfg)["DEM-01"]
os.makedirs(GOLDEN, exist_ok=True)
rendered = {f"{mode}.md": builder.build(mode, task, EXTRAS) for mode in MODES}
rendered["identity.md"] = builder.identity()
for name, content in rendered.items():
    with open(os.path.join(GOLDEN, name), "w") as fh:
        fh.write(content)
    reference = open(os.path.join(ENGINE, "tests", "golden", name)).read()
    print(name, "equals gen-harness's golden file" if content == reference else "DIFFERS from gen-harness's golden file")
