"""Records the document samples: every call gen-harness 1.14.2's own tests make to the document formats (docformat),
the traceability helpers (trace), the project structure (layout.classify) and the rule selectors (rules._overlap),
with gen-harness's result. The port must return the same for each.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-document-samples.py

Writes test/fixtures/documents/samples.json. Duplicate calls are kept once. Python tuples become lists, None null.
"""
import json
import os
import sys
import unittest

ENGINE = os.environ["GEN_HARNESS"]
sys.path.insert(0, ENGINE)
sys.path.insert(0, os.path.join(ENGINE, "tests"))
from genharness import docformat, layout, rules, trace  # noqa: E402
from genharness.version import __version__  # noqa: E402

assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "documents"))
MODULES = ["test_structure", "test_task_text", "test_gaps", "test_approval_chain", "test_plan", "test_quality",
           "test_adopt", "test_contracts", "test_replan"]
CAPTURED = {
    docformat: ["check_requirements", "check_spec", "check_adr", "check_assessment", "check_stage_contract",
                "check_submission", "check_rule_topic", "adr_status", "front_matter", "sections", "fields", "items"],
    trace: ["extract_section", "status_of", "anchors"],
    rules: ["_overlap"],
}
samples, seen = [], set()


def plain(value):
    return json.loads(json.dumps(value, default=str))


def wrap(module, name):
    original = getattr(module, name)

    def recorded(*args):
        result = original(*args)
        key = json.dumps([module.__name__, name, plain(list(args))], sort_keys=True)
        if key not in seen:
            seen.add(key)
            samples.append({"fn": f"{module.__name__.split('.')[-1]}.{name}", "args": plain(list(args)), "result": plain(result)})
        return result
    setattr(module, name, recorded)


def wrap_classify():
    original = layout.classify

    def recorded(rel, cfg):
        result = original(rel, cfg)
        small = {"layout": cfg.get("layout") or {}, "project": {"base_package": cfg["project"].get("base_package", "")}}
        key = json.dumps(["classify", rel, plain(small)], sort_keys=True)
        if key not in seen:
            seen.add(key)
            samples.append({"fn": "layout.classify", "args": [rel, plain(small)], "result": plain(list(result))})
        return result
    layout.classify = recorded


for module, names in CAPTURED.items():
    for name in names:
        wrap(module, name)
wrap_classify()
result = unittest.TextTestRunner(verbosity=0).run(unittest.defaultTestLoader.loadTestsFromNames(MODULES))
if not result.wasSuccessful():
    raise SystemExit("gen-harness's tests failed; nothing recorded")
os.makedirs(HERE, exist_ok=True)
with open(os.path.join(HERE, "samples.json"), "w") as fh:
    fh.write("[\n" + ",\n".join(json.dumps(s, sort_keys=True) for s in samples) + "\n]\n")
counts = {}
for s in samples:
    counts[s["fn"]] = counts.get(s["fn"], 0) + 1
print(len(samples), "samples:", ", ".join(f"{k} {v}" for k, v in sorted(counts.items())))
