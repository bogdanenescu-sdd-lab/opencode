"""Records the isolation samples: every call gen-harness 1.14.2's own tests make to the sandbox presets (confine.command,
confine.writable, confine.hidden) and to the containment verdict (tripwire.breaches), with gen-harness's result.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-isolation-samples.py

Writes test/fixtures/isolation/samples.jsonl. Folders made by the tests are written as <tmp1>, <tmp2>, ..., the temporary folder as <systmp>, /tmp as <slashtmp>
(after macOS's /private when the path was resolved), the home folder as <home>.
For breaches, the ledger as it was at the call is kept, so the replay judges the same entries; a call whose verdict
set inbox commits aside is recorded with the refused list it wrote.
"""
import json
import os
import re
import sys
import tempfile
import unittest

ENGINE = os.environ["GEN_HARNESS"]
sys.path.insert(0, ENGINE)
sys.path.insert(0, os.path.join(ENGINE, "tests"))
from genharness import confine, tripwire  # noqa: E402
from genharness.version import __version__  # noqa: E402

assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "isolation"))
MODULES = ["test_confine", "test_hardening", "test_safety", "test_judged_tree", "test_remote"]
HOME = os.path.expanduser("~")
# A folder made by tempfile.mkdtemp, in the temporary folder or (for a place outside it) in the home folder. Each one
# becomes <tmp1>, <tmp2>, ... in order of first appearance in the sample. macOS's /private prefix (a real path) stays
# in front of the placeholder: whether a path was resolved is part of what the code decides on.
MADE = re.compile(r"(/var/folders/[A-Za-z0-9_+-]+/[A-Za-z0-9_+-]+/T/(?:tmp|genh-)[a-z0-9_]{8}(?:\.git)?)|(" + re.escape(HOME) + r"/tmp[a-z0-9_]{8})|(?:(?<=/private)|(?<![A-Za-z0-9_>]))(/tmp/(?:tmp|genh-)[a-z0-9_]{8})")
SYSTMP = re.compile(r"/var/folders/[A-Za-z0-9_+-]+/[A-Za-z0-9_+-]+/T(?![A-Za-z0-9_])")
SLASHTMP = re.compile(r"(?:(?<=/private)|(?<![A-Za-z0-9_>]))/tmp(?![A-Za-z0-9_])")
samples, seen = [], set()


def clean(sample):
    names = {}

    def made(match):
        folder = next(group for group in match.groups() if group)
        return names.setdefault(folder, f"<tmp{len(names) + 1}>")

    def text(value):
        value = MADE.sub(made, value.replace(ENGINE, "<engine>"))
        return SLASHTMP.sub("<slashtmp>", SYSTMP.sub("<systmp>", value)).replace(HOME, "<home>")

    def walk(value):
        if isinstance(value, str):
            return text(value)
        if isinstance(value, list):
            return [walk(item) for item in value]
        if isinstance(value, dict):
            return {key: walk(item) for key, item in value.items()}
        return value
    return walk(sample)


def add(sample):
    sample = clean(sample)
    key = json.dumps(sample, sort_keys=True)
    if key not in seen:
        seen.add(key)
        samples.append(sample)


def wrap(name):
    original = getattr(confine, name)

    def recorded(*args):
        result = original(*args)
        add({"fn": f"confine.{name}", "args": list(args), "result": result})
        return result
    setattr(confine, name, recorded)


def wrap_breaches():
    original = tripwire.breaches

    def recorded(before, after, state_dir):
        ledger = tripwire._ledger(state_dir)
        result = original(before, after, state_dir)
        add({"fn": "tripwire.breaches", "before": before, "after": after, "ledger": ledger, "result": result})
        return result
    tripwire.breaches = recorded


def main():
    for name in ("command", "writable", "hidden"):
        wrap(name)
    wrap_breaches()
    result = unittest.TextTestRunner(verbosity=0).run(unittest.defaultTestLoader.loadTestsFromNames(MODULES))
    if not result.wasSuccessful():
        raise SystemExit("gen-harness's tests failed; nothing recorded")
    os.makedirs(HERE, exist_ok=True)
    with open(os.path.join(HERE, "samples.jsonl"), "w") as fh:
        fh.write("".join(json.dumps(s, sort_keys=True) + "\n" for s in samples))
    counts = {}
    for s in samples:
        counts[s["fn"]] = counts.get(s["fn"], 0) + 1
    print(len(samples), "samples:", json.dumps(counts))


if __name__ == "__main__":
    tempfile.tempdir = None
    main()
