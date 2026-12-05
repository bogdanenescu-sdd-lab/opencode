"""Records the gate samples (D4): every input gen-harness 1.14.2's own detection tests give a bundled gate, with the
verdict the gate gave.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-gate-samples.py

It runs gen-harness's test modules for the bundled gates with every gate wrapped, so each call is recorded: the files
the gate could read, the changed files, the task and the configuration it was given, and its result. The tests pass,
so each recorded verdict is also the intended one. Writes:

  scenarios/d4-gates/samples.json   the inputs, one sample per gate call
  baseline/d4-gates.json            gen-harness's verdict on each sample

A file whose text a secret scanner would flag (the secrets gate's samples are realistic on purpose) is stored as
gzip + base64 and decoded when the sample is used, so the repository never holds the literal value.
"""
import base64
import gzip
import json
import os
import subprocess
import sys
import tempfile
import unittest

ENGINE = os.environ["GEN_HARNESS"]
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
MODULES = ["test_detection", "test_coherence_gates", "test_process_gate", "test_stack", "test_catalog"]
MAX_FILES, MAX_BYTES = 200, 200_000

sys.path.insert(0, ENGINE)
sys.path.insert(0, os.path.join(ENGINE, "tests"))
from genharness import gates  # noqa: E402
from genharness.version import __version__  # noqa: E402

assert __version__ == "1.14.2", f"gen-harness {__version__}; the samples are recorded against 1.14.2"

samples, current = [], {"test": "?"}
original = gates.load_plugins


def recording(root, files):
    loaded = original(root, files)
    catalog = {name: next((f for f in files if f.startswith("catalog:")), "?") for name in loaded}
    return {name: wrap(name, catalog[name], fn) for name, fn in loaded.items()}


def wrap(name, module, fn):
    def gate(ctx):
        sample = {"id": f"{current['test']}#{sum(s['test'] == current['test'] for s in samples) + 1}", "test": current["test"],
                  "gate": name, "module": module, "task": plain(vars(ctx.task)) if getattr(ctx, "task", None) else None,
                  "changed": list(getattr(ctx, "changed", []) or []), "locked_changed": list(getattr(ctx, "locked_changed", []) or []),
                  "cfg": plain(getattr(ctx, "cfg", {})), "checkpoint": getattr(ctx, "checkpoint", None),
                  "files": tree(ctx.root)}
        result = fn(ctx)
        sample["verdict"] = {"ok": result.ok, "summary": result.summary, "detail": result.detail, "kind": result.kind}
        samples.append(sample)
        return result
    return gate


def tree(root):
    """The files a gate could read. A project that is a git repository also keeps its history, as a git bundle
    (gzip + base64), so a gate that compares with the task's starting commit can be replayed: the replay clones the
    bundle and lays these files over it."""
    out, git = {}, os.path.exists(os.path.join(root, ".git"))
    if root in ("/", ""):
        return {"git": False, "files": {}}
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d != ".git")
        if folder != root and not files and not dirs:
            out[os.path.relpath(folder, root) + "/"] = None      # an empty folder
        for name in sorted(files):
            path = os.path.join(folder, name)
            if len(out) >= MAX_FILES or os.path.getsize(path) > MAX_BYTES:
                continue
            try:
                with open(path, encoding="utf-8") as fh:
                    out[os.path.relpath(path, root)] = fh.read()
            except UnicodeDecodeError:
                continue
    return {"git": git, "bundle": bundle(root) if git else None, "files": out, "indexed": indexed(root) if git else []}


def indexed(root):
    """The files in git's index: a new file a test staged is part of a diff against the checkpoint, an unstaged one not."""
    listed = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, text=True)
    return sorted(p for p in listed.stdout.split("\0") if p) if listed.returncode == 0 else []


def bundle(root):
    with tempfile.TemporaryDirectory() as folder:
        target = os.path.join(folder, "history.bundle")
        made = subprocess.run(["git", "bundle", "create", target, "--all"], cwd=root, capture_output=True)
        if made.returncode != 0:
            return None                      # a repository without a commit
        with open(target, "rb") as fh:
            return base64.b64encode(gzip.compress(fh.read(), mtime=0)).decode()


def plain(value):
    return json.loads(json.dumps(value, default=lambda v: vars(v) if hasattr(v, "__dict__") else str(v)))


class Recorder(unittest.TextTestResult):
    def startTest(self, test):
        current["test"] = test.id().split(".", 1)[1] if "." in test.id() else test.id()
        super().startTest(test)


def encode_flagged(path):
    """Files a secret scanner flags are stored as gzip + base64; the scan runs on the samples file itself."""
    folder = os.path.dirname(path)
    with tempfile.TemporaryDirectory() as out:
        subprocess.run(["docker", "run", "--rm", "-v", f"{folder}:/scan", "-v", f"{out}:/out", "zricethezav/gitleaks:v8.28.0",
                        "dir", "/scan", "--no-banner", "--redact", "--report-format", "json", "--report-path",
                        "/out/report.json", "--exit-code", "0"], check=True, capture_output=True)
        with open(os.path.join(out, "report.json")) as fh:
            return {finding["StartLine"] for finding in json.load(fh)}


def write_samples(path, encoded):
    for sample in samples:
        for name, text in sample["files"]["files"].items():
            if (sample["id"], name) in encoded:
                sample["files"]["files"][name] = {"gzip_base64": base64.b64encode(gzip.compress(text.encode(), mtime=0)).decode()}
    inputs = [{k: v for k, v in s.items() if k != "verdict"} for s in samples]
    with open(path, "w") as fh:
        fh.write("[\n" + ",\n".join(json.dumps(s, sort_keys=True) for s in inputs) + "\n]\n")


def main():
    gates.load_plugins = recording
    suite = unittest.defaultTestLoader.loadTestsFromNames(MODULES)
    result = unittest.TextTestRunner(resultclass=Recorder, verbosity=0).run(suite)
    if not result.wasSuccessful():
        raise SystemExit("gen-harness's tests failed; nothing recorded")
    folder = os.path.join(HERE, "scenarios", "d4-gates")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, "samples.json")
    # One sample per line, so a flagged line names the sample; every file of a flagged sample is encoded.
    encoded = set()
    for _ in range(3):
        write_samples(path, encoded)
        flagged = encode_flagged(path)
        if not flagged:
            break
        ids = {samples[line - 2]["id"] for line in flagged if 2 <= line <= len(samples) + 1}
        encoded |= {(s["id"], name) for s in samples if s["id"] in ids for name in s["files"]["files"]}
    else:
        raise SystemExit("the secret scanner still flags the samples file")
    with open(os.path.join(HERE, "baseline", "d4-gates.json"), "w") as fh:
        json.dump({s["id"]: s["verdict"] for s in samples}, fh, indent=1, sort_keys=True)
        fh.write("\n")
    gates_seen = sorted({s["gate"] for s in samples})
    print(f"{len(samples)} samples of {len(gates_seen)} gates ({', '.join(gates_seen)}); "
          f"{len({i for i, _ in encoded})} stored encoded; {sum(s['files']['git'] for s in samples)} need git history")


if __name__ == "__main__":
    main()
