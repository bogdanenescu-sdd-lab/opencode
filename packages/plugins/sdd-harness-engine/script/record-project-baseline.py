"""Records what gen-harness 1.14.2 makes of each fixture project under test/fixtures/projects: the backlog's problems
(protect checks off until HX-5), the gaps in the requirement -> specification -> task chain, the format problems of
every document, the structure scan, the rule topics, and for each task its rules, decisions, pending approvals, file
layout and contracts.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-project-baseline.py
"""
import json
import os
import sys

sys.path.insert(0, os.environ["GEN_HARNESS"])
from genharness import backlog, config, documents, layout, protect, rules, trace  # noqa: E402
from genharness.context import ContextBuilder  # noqa: E402
from genharness.version import __version__  # noqa: E402

assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"
HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "projects"))
for module, name in [(protect, "task_problems"), (protect, "text_problems"), (protect, "floor_problems"), (protect, "setup_problems")]:
    setattr(module, name, lambda *args, **kwargs: [])
EXTRAS = {"verify": "- `make test`", "failure": "Gate `tests` failed: 1 test failed", "history": "attempt 1 (implement): tests"}


def attempt(work):
    try:
        return work()
    except Exception as exc:          # noqa: BLE001 - the error is part of what is recorded
        return {"error": type(exc).__name__, "message": str(exc)}


for name in sorted(os.listdir(HERE)):
    root = os.path.join(HERE, name)
    os.chdir(root)
    cfg = config.load_config(root)
    tasks = backlog.load(root, cfg)
    builder = ContextBuilder(root, cfg)
    out = {
        "validate": backlog.validate(root, tasks, cfg),
        "trace": trace.check(root, tasks, cfg),
        "documents": documents.problems(root, cfg),
        "layout": layout.scan(root, cfg),
        "rules": {"problems": rules.problems(root, cfg), "always": rules.always_text(root, cfg), "names": rules.names(root, cfg)},
        "identity": builder.identity(),
        "tasks": {tid: {
            "rules": rules.for_task(root, cfg, t),
            "decisions": documents.decisions_for(root, cfg, t),
            "waiting": documents.waiting(root, t, cfg),
            "layout": layout.for_task(cfg, t),
            "layout_problems": layout.task_problems(root, t, cfg),
            "implement": attempt(lambda t=t: builder.build("implement", t, {})),
            "fix": attempt(lambda t=t: builder.build("fix", t, EXTRAS)),
        } for tid, t in tasks.items()},
    }
    with open(os.path.join(root, "expected.json"), "w") as fh:
        json.dump(out, fh, indent=2, sort_keys=True)
        fh.write("\n")
    print(name, "recorded:", len(out["validate"]), "backlog problems,", len(out["trace"]), "chain gaps,",
          len(out["documents"]), "document problems,", len(out["layout"]), "structure problems")
