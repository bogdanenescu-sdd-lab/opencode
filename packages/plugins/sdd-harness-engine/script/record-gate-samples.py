"""Records the gate samples: every gate gen-harness 1.14.2's own tests run (Gates.run_one), with the files the gate
could read, its configuration, the task and the changed files, and its result; plus every call to the pure helpers
behind the gates (checks, redact, protect, condense, the output-regex reporter).

    GEN_HARNESS=/path/to/gen-harness python3 script/record-gate-samples.py

Writes test/fixtures/gates/samples.jsonl (one sample per line) and blobs.json: configurations and project folders
are stored once there, by hash, and a sample names them. A gate run whose project folder is too large to keep, or
that uses a Python gate plugin, is counted and left out. A project that is a git repository keeps its history as a git
bundle, so the replay can clone it. The project folder of a sample is written
as <root>; other temporary folders as <tmp>, the home folder as <home>, gen-harness's checkout as <engine>. A sample a
secret scanner flags is stored gzip + base64 in `encoded`, so the repository never holds a realistic secret.
"""
import base64
import dataclasses
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

ENGINE = os.environ["GEN_HARNESS"]
sys.path.insert(0, ENGINE)
sys.path.insert(0, os.path.join(ENGINE, "tests"))
from genharness import checks, gates, protect, redact, reporters  # noqa: E402
from genharness.version import __version__  # noqa: E402

assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "gates"))
MODULES = ["test_test_reports", "test_changed_files", "test_judged_tree", "test_protect", "test_redact", "test_core",
           "test_quality", "test_task_floor", "test_safety", "test_hardening"]
MAX_FILES, MAX_BYTES = 300, 200_000
samples, seen, current, blobs, left_out = [], set(), {"test": "?"}, {}, {}
TMP = re.compile(r"(?:/private)?/var/folders/[A-Za-z0-9_+-]+/[A-Za-z0-9_+-]+/T/[^\s\"'/:,)\]]*|(?:/private)?/tmp/[^\s\"'/:,)\]]+")


def blob(value):
    """Stores a configuration or a project folder once; the sample names it by hash."""
    text = json.dumps(value, sort_keys=True)
    key = hashlib.sha256(text.encode()).hexdigest()[:16]
    blobs[key] = value
    return key


def clean(text, root=None):
    # The longer spelling first: macOS reaches /var/folders through /private/var/folders.
    for folder in sorted({root, os.path.realpath(root)}, key=len, reverse=True) if root else []:
        text = text.replace(folder, "<root>")
    text = text.replace(ENGINE, "<engine>").replace(os.path.expanduser("~"), "<home>")
    return TMP.sub("<tmp>", text)


def plain(value):
    def default(v):
        if dataclasses.is_dataclass(v):
            return dataclasses.asdict(v)
        if hasattr(v, "pattern"):
            return v.pattern
        return vars(v) if hasattr(v, "__dict__") else str(v)
    return json.loads(json.dumps(value, default=default))


def add(sample, root=None):
    sample = json.loads(clean(json.dumps(sample), root))
    for field in ("cfg", "full_cfg", "files"):
        if isinstance(sample.get(field), (dict, list)):
            sample[field] = blob(sample[field])
    if isinstance(sample.get("bundle"), str):
        sample["bundle"] = blob({"bundle": sample["bundle"]})
    key = json.dumps({k: v for k, v in sample.items() if k != "test"}, sort_keys=True)
    if key not in seen:
        seen.add(key)
        samples.append(sample)


def tree(root):
    """The files of a project folder; None when it is too large to keep or holds a copy of gen-harness (an adopted
    project: that copy is not test data)."""
    if os.path.isdir(os.path.join(root, ".harness", "engine")):
        return None
    out = {}
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d != ".git")
        if folder != root and not files and not dirs:
            out[os.path.relpath(folder, root) + "/"] = None      # an empty folder (or one holding only a .git)
        for name in sorted(files):
            path = os.path.join(folder, name)
            if os.path.islink(path) or (folder == root and name == ".git"):     # a worktree's pointer to its repository
                continue
            if len(out) >= MAX_FILES or os.path.getsize(path) > MAX_BYTES:
                return None
            try:
                with open(path, encoding="utf-8") as fh:
                    out[os.path.relpath(path, root)] = fh.read()
            except UnicodeDecodeError:
                return None
    return out


def wrap_gates():
    original = gates.Gates.run_one

    def run_one(self, name, task, changed, locked_changed, checkpoint=None):
        files = tree(self.root)
        catalog = [p for p in self.cfg.get("plugins", []) if p.startswith("catalog:")]
        sample = {"fn": "Gates.run_one", "test": current["test"], "gate": name, "cfg": plain(self.cfg),
                  "full_cfg": plain(self.full_cfg), "task": plain(task), "changed": list(changed),
                  "locked_changed": list(locked_changed), "protected_changed": list(self.protected_changed),
                  "exec": {"allow": self.exec.allow, "env_set": self.exec.env_set, "command": self.exec.command},
                  "files": files, "git": os.path.exists(os.path.join(self.root, ".git")),
                  "worktree": os.path.isfile(os.path.join(self.root, ".git"))}
        # What the precheck of required services says is part of the sample; the replay answers the same.
        sample["precheck"] = self.precheck(name) if self.precheck else None
        result = original(self, name, task, changed, locked_changed, checkpoint)
        sample["result"] = plain(dataclasses.asdict(result))
        python_plugin = [p for p in self.cfg.get("plugins", []) if not p.startswith("catalog:") and p.endswith(".py")]
        why = ("project folder too large to keep, or holding a copy of gen-harness" if files is None else
               "a planning stage's own gate, handed in by the stages (HX-10)" if name.startswith("stage-") else
               "a project's Python gate plugin (the port loads TypeScript and JavaScript plugins)" if python_plugin else "")
        if not why and sample["git"]:
            sample["bundle"] = bundle(self.root)
            sample["checkpoint"] = checkpoint
            listed = subprocess.run(["git", "ls-files", "-z"], cwd=self.root, capture_output=True, text=True)
            # A new file a test staged is part of a diff against the checkpoint; the replay stages the same files.
            sample["indexed"] = sorted(p for p in listed.stdout.split("\0") if p) if listed.returncode == 0 else []
        if why:
            left_out[why] = left_out.get(why, 0) + 1
        else:
            add(sample, self.root)
        return result
    gates.Gates.run_one = run_one


def bundle(root):
    """The repository's history as a git bundle (gzip + base64), so the replay can clone it: a gate that compares with
    the task's starting commit (migrations, coverage) sees the same commits. None for a repository without a commit."""
    with tempfile.TemporaryDirectory() as folder:
        target = os.path.join(folder, "history.bundle")
        if subprocess.run(["git", "bundle", "create", target, "--all"], cwd=root, capture_output=True).returncode != 0:
            return None
        with open(target, "rb") as fh:
            return base64.b64encode(gzip.compress(fh.read(), mtime=0)).decode()


def wrap(module, name, root_at=None):
    """Records each call; `root_at` is the position of an argument that is a project folder the function reads."""
    original = getattr(module, name)

    def recorded(*args):
        result = original(*args)
        root = args[root_at] if root_at is not None and root_at < len(args) else None
        files = tree(root) if root else None
        if root and files is None:
            reason = "helper call on a folder too large to keep, or holding a copy of gen-harness"
            left_out[reason] = left_out.get(reason, 0) + 1
            return result
        values = [plain(a) for a in args]
        cfgs = {str(i): blob(json.loads(clean(json.dumps(v), root))) for i, v in enumerate(values) if isinstance(v, dict) and "backlog_rules" in v}
        values = [{"cfg": cfgs[str(i)]} if str(i) in cfgs else v for i, v in enumerate(values)]
        sample = {"fn": f"{module.__name__.split('.')[-1]}.{name}", "test": current["test"], "args": values, "result": plain(result)}
        if files is not None:
            sample["files"] = files
        add(sample, root)
        return result
    setattr(module, name, recorded)


class Recorder(unittest.TextTestResult):
    def startTest(self, test):
        current["test"] = test.id()
        super().startTest(test)


def encode_flagged(folder):
    """{file name: flagged line numbers} for the samples and blobs files."""
    with tempfile.TemporaryDirectory() as out:
        subprocess.run(["docker", "run", "--rm", "-v", f"{folder}:/scan", "-v", f"{out}:/out",
                        "zricethezav/gitleaks:v8.28.0", "dir", "/scan", "--no-banner", "--redact", "--report-format",
                        "json", "--report-path", "/out/report.json", "--exit-code", "0"], check=True, capture_output=True)
        with open(os.path.join(out, "report.json")) as fh:
            found = {}
            for finding in json.load(fh):
                found.setdefault(os.path.basename(finding["File"]), set()).add(finding["StartLine"])
            return found


def write_blobs(path, encoded):
    """One blob per line after the opening brace; a flagged one is stored gzip + base64."""
    lines = []
    for key in sorted(blobs):
        value = blobs[key]
        if key in encoded:
            value = {"encoded": base64.b64encode(gzip.compress(json.dumps(value, sort_keys=True).encode(), mtime=0)).decode()}
        lines.append(f"{json.dumps(key)}: {json.dumps(value, sort_keys=True)}")
    with open(path, "w") as fh:
        fh.write("{\n" + ",\n".join(lines) + "\n}\n")


def write(path, encoded):
    with open(path, "w") as fh:
        for index, sample in enumerate(samples):
            if index in encoded:
                blob = base64.b64encode(gzip.compress(json.dumps(sample, sort_keys=True).encode(), mtime=0)).decode()
                sample = {"fn": sample["fn"], "encoded": blob}
            fh.write(json.dumps(sample, sort_keys=True) + "\n")


def main():
    wrap_gates()
    for fn, root_at in (("readable", 0), ("scope", None), ("locked", None), ("nostub", 0), ("size", 0), ("hastests", None),
                        ("headings", 0)):
        wrap(checks, fn, root_at)
    wrap(redact, "text")
    for fn, root_at in (("reserved", None), ("touched", None), ("task_problems", None), ("floor_problems", 2),
                        ("setup_problems", None), ("kind_outside", None), ("earlier_tests", None), ("installed_once", None),
                        ("text_problems", 0)):
        wrap(protect, fn, root_at)
    wrap(gates, "condense")
    original_counts = reporters.OutputRegex.counts

    def counts(self, root, output):
        result = original_counts(self, root, output)
        add({"fn": "OutputRegex.counts", "test": current["test"], "args": [{k: v.pattern for k, v in self.patterns.items()},
             self.combine, output], "result": result})
        return result
    reporters.OutputRegex.counts = counts
    result = unittest.TextTestRunner(resultclass=Recorder, verbosity=0).run(unittest.defaultTestLoader.loadTestsFromNames(MODULES))
    if not result.wasSuccessful():
        raise SystemExit("gen-harness's tests failed; nothing recorded")
    os.makedirs(HERE, exist_ok=True)
    path, blob_path = os.path.join(HERE, "samples.jsonl"), os.path.join(HERE, "blobs.json")
    encoded, encoded_blobs, keys = set(), set(), sorted(blobs)
    for _ in range(4):
        write(path, encoded)
        write_blobs(blob_path, encoded_blobs)
        flagged = encode_flagged(HERE)
        new_samples = {line - 1 for line in flagged.get("samples.jsonl", set())} - encoded
        new_blobs = {keys[line - 2] for line in flagged.get("blobs.json", set()) if 2 <= line < len(keys) + 2} - encoded_blobs
        if not flagged:
            break
        if not new_samples and not new_blobs:
            raise SystemExit(f"the secret scanner flags lines that cannot be encoded: {flagged}")
        encoded |= new_samples
        encoded_blobs |= new_blobs
    else:
        raise SystemExit("the secret scanner still flags the samples")
    encoded = encoded | {f"blob:{k}" for k in encoded_blobs}
    kinds = {}
    for s in samples:
        kinds[s["fn"]] = kinds.get(s["fn"], 0) + 1
    print(len(samples), "samples,", len(blobs), "blobs,", len(encoded), "encoded; left out:", json.dumps(left_out))
    print(json.dumps(kinds))


if __name__ == "__main__":
    main()
