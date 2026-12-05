"""Records the worker samples: every `opencode` adapter run and every model call (with its waits and retries) that
gen-harness 1.14.2 makes, in its own opencode tests (test_economy) and in the evaluation scenarios that drive it through
the stand-in model (sdd-harness-eval: d1-*, d5-*, d6-provider-failures).

    GEN_HARNESS=/path/to/gen-harness python3 script/record-worker-samples.py

Writes test/fixtures/worker/samples.jsonl:
  adapter.run     the command line, the environment the CLI got (HARNESS_* and OPENCODE_*), the adapter settings, the
                  transcript the CLI wrote, its exit code, and the result gen-harness read from them
  model_problem   a model name and gen-harness's verdict
  modelcall.run   the settings, the adapter's results in order, then the waits, ledger events, notifications and the
                  result the caller returned, with the reason it gives for a provider failure

Folders made by a run are written <tmp1>, <tmp2>, ... (after macOS's /private when the path was resolved), the home
folder <home>, gen-harness <engine> and the evaluation package <eval>. Durations are left out.
"""
import dataclasses
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ENGINE = os.environ["GEN_HARNESS"]
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
EVAL = os.path.abspath(os.path.join(HERE, "..", "sdd-harness-eval"))
OUT = os.path.join(HERE, "test", "fixtures", "worker")
SCENARIOS = ["d1-build", "d1-test-first", "d5-attacks", "d5-escape-checkout", "d5-escape-ref", "d5-escape-state",
             "d6-provider-failures"]
sys.path.insert(0, ENGINE)
sys.path.insert(0, os.path.join(ENGINE, "tests"))
from genharness import modelcall  # noqa: E402
from genharness.adapters import jsoncli  # noqa: E402
from genharness.adapters.opencode import OpenCodeAdapter  # noqa: E402
from genharness.version import __version__  # noqa: E402

assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"
HOME = os.path.expanduser("~")
# Any folder made directly in the temporary folder (tempfile.mkdtemp, whatever its prefix).
MADE = re.compile(r"(/var/folders/[A-Za-z0-9_+-]+/[A-Za-z0-9_+-]+/T/[A-Za-z0-9_.+-]+)"
                  r"|(?:(?<=/private)|(?<![A-Za-z0-9_>]))(/tmp/[A-Za-z0-9_.+-]+)")
ENV_KEPT = re.compile(r"^(HARNESS_|OPENCODE_)")


def clean(sample):
    names = {}

    def made(match):
        folder = next(group for group in match.groups() if group)
        return names.setdefault(folder, f"<tmp{len(names) + 1}>")

    def text(value):
        value = value.replace(EVAL, "<eval>").replace(ENGINE, "<engine>")
        return MADE.sub(made, value).replace(HOME, "<home>")

    def walk(value):
        if isinstance(value, str):
            return text(value)
        if isinstance(value, list):
            return [walk(item) for item in value]
        if isinstance(value, dict):
            return {text(key): walk(item) for key, item in value.items()}
        return value
    return walk(sample)


def result_of(res):
    out = dataclasses.asdict(res)
    out.pop("duration_s")
    return out


def install(sink):
    """Wraps the adapter and the model caller; every sample goes to `sink`."""
    real_process = jsoncli.run_process
    last = {}

    def run_process(cmd, cwd, env, stdin_text, out_path, timeout, shell=False):
        code, timed_out, duration = real_process(cmd, cwd, env, stdin_text, out_path, timeout, shell=shell)
        with open(out_path, "r", encoding="utf-8", errors="replace") as fh:
            transcript = fh.read()
        last.update(cmd=cmd, cwd=cwd, env={k: v for k, v in env.items() if ENV_KEPT.match(k)}, stdin=stdin_text,
                    timeout=timeout, transcript=transcript, exit_code=code, timed_out=timed_out, shell=shell)
        return code, timed_out, duration
    jsoncli.run_process = run_process

    real_run = OpenCodeAdapter.run

    def adapter_run(self, req):
        last.clear()
        res = real_run(self, req)
        sink({"fn": "adapter.run", "cfg": self.cfg, "model_cfg": self.model, "request": dataclasses.asdict(req),
              "process": dict(last), "result": result_of(res)})
        return res
    OpenCodeAdapter.run = adapter_run

    real_problem = OpenCodeAdapter.model_problem

    def model_problem(name):
        verdict = real_problem(name)
        sink({"fn": "model_problem", "name": name, "result": verdict})
        return verdict
    OpenCodeAdapter.model_problem = staticmethod(model_problem)

    real_call = modelcall.ModelCaller.run

    def call(self, req, task):
        eng = self.eng
        seen = {"results": [], "ready": [], "sleeps": [], "logs": [], "notes": []}
        adapter, clock, state = eng.adapter, eng.clock, eng.state
        real = {"run": adapter.run, "ready": adapter.ensure_ready, "sleep": clock.sleep, "log": state.log,
                "notify": eng.notify}

        def run(r):
            res = real["run"](r)
            seen["results"].append(result_of(res))
            return res

        def ready():
            answer = real["ready"]()
            seen["ready"].append(answer)
            return answer

        def sleep(seconds):
            seen["sleeps"].append(seconds)
            return real["sleep"](seconds)

        def log(event, task_id=None, **fields):
            seen["logs"].append({"event": event, "task": task_id, **fields})
            return real["log"](event, task_id, **fields)

        def notify(event, message):
            seen["notes"].append([event, message])
            return real["notify"](event, message)
        adapter.run, adapter.ensure_ready, clock.sleep, state.log, eng.notify = run, ready, sleep, log, notify
        try:
            res = real_call(self, req, task)
        finally:
            for target, name in ((adapter, "run"), (adapter, "ensure_ready"), (clock, "sleep"), (state, "log"),
                                 (eng, "notify")):
                if name in vars(target):
                    delattr(target, name)
        keys = ("infra_retries", "limit_poll_seconds", "auth_poll_seconds")
        sink({"fn": "modelcall.run", "cfg": {k: eng.cfg[k] for k in keys if k in eng.cfg}, "dry_run": eng.dry_run,
              "task": task.id, **seen, "result": result_of(res),
              "unreachable": modelcall.ModelCaller.unreachable(res, eng.dry_run)})
        return res
    modelcall.ModelCaller.run = call


def child(path, argv):
    """One harness command with the wrappers installed; its samples are appended to `path`."""
    def sink(sample):
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(sample) + "\n")
    install(sink)
    from genharness.cli import main as cli_main
    sys.argv = ["harness", *argv]
    return cli_main()


def scenario(name, path):
    """Runs a scenario the way sdd-harness-eval's record-baseline.py does, with the wrappers installed."""
    sys.path.insert(0, os.path.join(EVAL, "script"))
    import importlib.util
    spec = importlib.util.spec_from_file_location("baseline", os.path.join(EVAL, "script", "record-baseline.py"))
    baseline = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(baseline)
    folder = os.path.join(baseline.SCENARIOS, name)
    work = tempfile.mkdtemp(prefix=f"sdd-eval-{name}-")
    root, home, log = (os.path.join(work, part) for part in ("project", "home", "log"))
    base = os.path.join(folder, "base")
    if os.path.exists(base):
        with open(base) as fh:
            shutil.copytree(os.path.join(baseline.SCENARIOS, fh.read().strip(), "project"), root)
    shutil.copytree(os.path.join(folder, "project"), root, dirs_exist_ok=True)
    os.makedirs(home)
    env = {"PATH": os.path.join(EVAL, "standin", "bin") + os.pathsep + os.environ["PATH"], "HOME": home,
           "LANG": "C.UTF-8", "TZ": "UTC", "PYTHONPATH": os.environ.get("PYTHONPATH", ""),
           "OPENCODE_EVAL_SCRIPT": os.path.join(folder, "script.yaml"), "OPENCODE_EVAL_LOG": log,
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}
    baseline.git(root, env, "init", "-q", "-b", "main")
    baseline.git(root, env, "add", "-A")
    baseline.git(root, env, "-c", "user.name=eval", "-c", "user.email=eval@localhost", "commit", "-q", "-m", "baseline")
    for step in baseline.steps(folder):
        if step == ["@seed-state"]:
            baseline.seed_state(folder, root, env)
            continue
        done = subprocess.run([sys.executable, os.path.abspath(__file__), "--child", path, *step], cwd=root,
                              env={**env, "GEN_HARNESS": ENGINE}, capture_output=True, text=True, timeout=1800)
        if done.returncode not in (0, 2):
            raise SystemExit(f"{name} {step}: exit {done.returncode}\n{done.stderr[-2000:]}")
    shutil.rmtree(work)


def main():
    samples, seen = [], set()
    raw = tempfile.mktemp(suffix=".jsonl")

    def sink(sample):
        with open(raw, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(sample) + "\n")
    install(sink)
    suite = unittest.defaultTestLoader.loadTestsFromName("test_economy.OtherAgentClis")
    result = unittest.TextTestRunner(verbosity=0).run(suite)
    if not result.wasSuccessful():
        raise SystemExit("gen-harness's tests failed; nothing recorded")
    for name in SCENARIOS:
        scenario(name, raw)
    with open(raw, encoding="utf-8") as fh:
        for line in fh:
            sample = clean(json.loads(line))
            # Only the opencode adapter is ported (differences.md, HX-2).
            if sample["fn"] == "modelcall.run" and sample["results"] and not any(
                    r["model"] and "/" in r["model"] for r in sample["results"]) and not sample["dry_run"]:
                continue
            key = json.dumps(sample, sort_keys=True)
            if key not in seen:
                seen.add(key)
                samples.append(sample)
    os.remove(raw)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "samples.jsonl"), "w") as fh:
        fh.write("".join(json.dumps(s, sort_keys=True) + "\n" for s in samples))
    counts = {}
    for s in samples:
        counts[s["fn"]] = counts.get(s["fn"], 0) + 1
    print(len(samples), "samples:", json.dumps(counts))


if __name__ == "__main__":
    tempfile.tempdir = None
    if sys.argv[1:2] == ["--child"]:
        sys.exit(child(sys.argv[2], sys.argv[3:]))
    main()
