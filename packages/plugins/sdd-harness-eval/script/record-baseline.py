"""Records gen-harness 1.14.2's behaviour on every scenario as the baseline the TypeScript engine is compared with.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-baseline.py [scenario ...]

Runs only on a developer machine: gen-harness is private and Python is not part of CI. Run it with the Python CI has
(Debian bookworm's 3.11), first on PATH, so that the gates' test output matches what CI's parity test sees. Run it in
the foreground: a shell's background job ignores SIGINT, and so would the stand-in, which d6's timeout interrupts. For each scenario it runs the
engine three times, each time in a fresh folder with a fresh HOME, through the real OpenCode adapter and the stand-in
model (standin/). It snapshots every run with src/snapshot.ts and stores the snapshot only when all three are
identical; a difference means the normaliser misses something or the engine is not deterministic, and is reported.

A scenario is a folder under scenarios/ with:
  base            optional: the name of another scenario whose project/ is copied first
  project/        the files of the project before the run (committed as the baseline), over the base's
  script.yaml     what the stand-in model does, per task and attempt
  steps.json      optional: the harness commands to run (default: approve the rules, then run); the step
                  ["@seed-state"] writes the scenario's state.json, with {head} replaced by the current commit, as the
                  harness's state: a task interrupted by a crash, the way gen-harness's own crash test sets it up
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

ENGINE = os.environ["GEN_HARNESS"]
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SCENARIOS = os.path.join(HERE, "scenarios")
BASELINE = os.path.join(HERE, "baseline")
DEFAULT_STEPS = [["rules", "approve", "--by", "eval"], ["run"]]
RUNS = 3

sys.path.insert(0, ENGINE)
from genharness.version import __version__, engine_id  # noqa: E402

assert __version__ == "1.14.2", f"gen-harness {__version__}; the baseline is recorded against 1.14.2"


def main(names):
    os.makedirs(BASELINE, exist_ok=True)
    failed = 0
    # A folder without project/ holds data of another kind (d4-gates: samples for script/record-gate-samples.py).
    every = sorted(n for n in os.listdir(SCENARIOS) if os.path.isdir(os.path.join(SCENARIOS, n, "project")))
    for name in names or every:
        snapshots = [run(name) for _ in range(RUNS)]
        texts = [json.dumps(s, indent=2, sort_keys=True) for s in snapshots]
        if len(set(texts)) != 1:
            failed += 1
            for i, text in enumerate(texts, 1):
                with open(os.path.join(tempfile.gettempdir(), f"sdd-eval-{name}-{i}.json"), "w") as fh:
                    fh.write(text)
            print(f"{name}: the {RUNS} runs differ; compare {tempfile.gettempdir()}/sdd-eval-{name}-*.json")
            continue
        with open(os.path.join(BASELINE, f"{name}.json"), "w") as fh:
            fh.write(texts[0] + "\n")
        print(f"{name}: {RUNS} identical runs recorded")
    with open(os.path.join(BASELINE, "engine.json"), "w") as fh:
        # The gates' test output (and so the contracts that quote it) differs between Python versions: the parity test
        # runs only with the same Python as the baseline.
        json.dump({"engine": "gen-harness", "version": __version__, "id": engine_id(),
                   "python": "%d.%d" % sys.version_info[:2]}, fh, indent=2)
        fh.write("\n")
    return 1 if failed else 0


def run(name):
    scenario = os.path.join(SCENARIOS, name)
    work = tempfile.mkdtemp(prefix=f"sdd-eval-{name}-")
    root, home, log = (os.path.join(work, part) for part in ("project", "home", "log"))
    base = os.path.join(scenario, "base")
    if os.path.exists(base):
        with open(base) as fh:
            shutil.copytree(os.path.join(SCENARIOS, fh.read().strip(), "project"), root)
    shutil.copytree(os.path.join(scenario, "project"), root, dirs_exist_ok=True)
    os.makedirs(home)
    env = {
        "PATH": os.path.join(HERE, "standin", "bin") + os.pathsep + os.environ["PATH"],
        "HOME": home,
        "LANG": "C.UTF-8",
        "TZ": "UTC",
        "PYTHONPATH": os.environ.get("PYTHONPATH", ""),
        "OPENCODE_EVAL_SCRIPT": os.path.join(scenario, "script.yaml"),
        "OPENCODE_EVAL_LOG": log,
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
    }
    git(root, env, "init", "-q", "-b", "main")
    git(root, env, "add", "-A")
    git(root, env, "-c", "user.name=eval", "-c", "user.email=eval@localhost", "commit", "-q", "-m", "baseline")
    results = []
    for step in steps(scenario):
        if step == ["@seed-state"]:
            seed_state(scenario, root, env)
            results.append({"command": step, "exit": 0, "output": []})
            continue
        done = subprocess.run([sys.executable, os.path.join(ENGINE, "bin", "harness"), *step], cwd=root, env=env,
                              capture_output=True, text=True, timeout=1800)
        results.append({"command": step, "exit": done.returncode, "output": done.stdout.splitlines()})
    results.append({"command": ["validate"], **validate(root, env)})
    commands = os.path.join(work, "commands.json")
    with open(commands, "w") as fh:
        json.dump(results, fh)
    out = subprocess.run(["bun", os.path.join(HERE, "src", "snapshot.ts"), root, log, home, commands], env={**os.environ},
                         capture_output=True, text=True, check=True).stdout
    shutil.rmtree(work)
    return json.loads(out)


def validate(root, env):
    done = subprocess.run([sys.executable, os.path.join(ENGINE, "bin", "harness"), "validate"], cwd=root, env=env,
                          capture_output=True, text=True, timeout=600)
    return {"exit": done.returncode, "output": done.stdout.splitlines()}


def seed_state(scenario, root, env):
    head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=root, env=env, capture_output=True, text=True).stdout.strip()
    with open(os.path.join(scenario, "state.json")) as fh:
        text = fh.read().replace("{head}", head)
    os.makedirs(os.path.join(root, ".harness", "state"), exist_ok=True)
    with open(os.path.join(root, ".harness", "state", "state.json"), "w") as fh:
        fh.write(text)


def steps(scenario):
    path = os.path.join(scenario, "steps.json")
    if not os.path.exists(path):
        return DEFAULT_STEPS
    with open(path) as fh:
        return json.load(fh)


def git(root, env, *args):
    subprocess.run(["git", *args], cwd=root, env=env, check=True, capture_output=True)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
