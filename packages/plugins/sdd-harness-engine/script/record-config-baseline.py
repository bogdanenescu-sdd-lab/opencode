"""Records what gen-harness 1.14.2 makes of each configuration fixture, as the port's expected result.

    GEN_HARNESS=/path/to/gen-harness python3 script/record-config-baseline.py

For a valid fixture it writes expected.json: the effective configuration, with the differences the port makes on
purpose removed (the model only runs through OpenCode, so the claude-code, codex and shell adapter settings are not
part of it; differences.md lists the rest). For an invalid one (under _invalid/) it writes expected-error.txt with gen-harness's message, so a
reviewer can compare it with the port's.
"""
import json
import os
import sys

sys.path.insert(0, os.environ["GEN_HARNESS"])
from genharness import config  # noqa: E402
from genharness.version import __version__  # noqa: E402

HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "config"))
assert __version__ == "1.14.2", f"recorded against gen-harness {__version__}, expected 1.14.2"


def fixtures():
    for top in sorted(os.listdir(HERE)):
        if top == "_invalid":
            for name in sorted(os.listdir(os.path.join(HERE, top))):
                yield os.path.join(HERE, top, name), False
        elif not top.startswith("_"):
            yield os.path.join(HERE, top), True


for root, valid in fixtures():
    os.chdir(root)       # gen-harness also looks a profile up relative to the working directory; the port doesn't
    try:
        cfg = config.load_config(root)
    except config.ConfigError as exc:
        if valid:
            raise
        # No absolute path of the machine that recorded it: the fixture folder is written as <fixture>.
        open(os.path.join(root, "expected-error.txt"), "w").write(str(exc).replace(root, "<fixture>") + "\n")
        print("refused ", os.path.relpath(root, HERE))
        continue
    if not valid:
        raise SystemExit(f"{root}: gen-harness accepted a fixture that should be refused")
    out = {k: v for k, v in cfg.items() if not k.startswith("_")}
    out["adapters"] = {"opencode": out["adapters"]["opencode"]}
    # HX-8b: an attempt runs as the harness's worker agent unless the project names another, and the shell commands
    # it may run are listed in `shell` (gen-harness listed them as claude-code allowed_tools).
    opencode = out["adapters"]["opencode"]
    opencode["agent"] = opencode["agent"] or "harness-worker"
    opencode.setdefault("shell", [])
    with open(os.path.join(root, "expected.json"), "w") as fh:
        json.dump(out, fh, indent=2, sort_keys=True)
        fh.write("\n")
    print("recorded", os.path.relpath(root, HERE))
