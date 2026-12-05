"""Records what gen-harness 1.14.2 makes of each backlog fixture, as the port's expected result.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-backlog-baseline.py

For a valid fixture it writes expected.json: the loaded tasks, their order and the backlog's problems. The checks
the port has not taken over yet (protect, layout: HX-4 and HX-5) are switched off while recording, so the comparison
covers exactly what is ported; when they arrive, the fixtures are recorded again with them on. For an invalid fixture
(under _invalid/), loading fails and expected-error.txt holds gen-harness's message.
"""
import dataclasses
import json
import os
import sys

sys.path.insert(0, os.environ["GEN_HARNESS"])
from genharness import backlog, config, layout, protect  # noqa: E402
from genharness.version import __version__  # noqa: E402

HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "backlog"))
assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"

NOT_YET_PORTED = [(protect, "task_problems"), (protect, "text_problems"), (protect, "floor_problems"),
                  (protect, "setup_problems"), (layout, "task_problems")]
for module, name in NOT_YET_PORTED:
    setattr(module, name, lambda *args, **kwargs: [])


def fixtures():
    for top in sorted(os.listdir(HERE)):
        if top == "_invalid":
            for name in sorted(os.listdir(os.path.join(HERE, top))):
                yield os.path.join(HERE, top, name), False
        else:
            yield os.path.join(HERE, top), True


for root, valid in fixtures():
    os.chdir(root)
    cfg = config.load_config(root)
    try:
        tasks = backlog.load(root, cfg)
    except backlog.BacklogError as exc:
        if valid:
            raise
        open(os.path.join(root, "expected-error.txt"), "w").write(str(exc).replace(root, "<fixture>") + "\n")
        print("refused ", os.path.relpath(root, HERE))
        continue
    if not valid:
        raise SystemExit(f"{root}: gen-harness loaded a backlog that should be refused")
    problems = backlog.validate(root, tasks, cfg)
    try:
        order = [t.id for t in backlog.topo_order(tasks)]
    except backlog.BacklogError:
        order = None
    out = {"tasks": {tid: dataclasses.asdict(t) for tid, t in tasks.items()}, "order": order,
           "problems": [p.replace(root, "<fixture>") for p in problems]}
    with open(os.path.join(root, "expected.json"), "w") as fh:
        json.dump(out, fh, indent=2, sort_keys=True)
        fh.write("\n")
    print("recorded", os.path.relpath(root, HERE), f"({len(problems)} problems)")
