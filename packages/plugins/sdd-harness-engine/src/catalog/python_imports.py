"""What Python source files import, for the `slices` gate (slice_imports.ts). Python's own parser decides what the code
says, so every way of naming a module counts and a file that does not parse is refused - the same parser gen-harness
used. Reads {"files": [{"path": ..., "module": [parts]}]} as JSON on stdin; writes, per file,
{"imports": [[line, [parts] or null], ...]} or {"syntax_error": line}. The walk is gen-harness 1.14.2's, unchanged."""
import ast
import json
import sys

DYNAMIC = ("import_module", "__import__")
EVALS = ("exec", "eval")


def _dotted(node):
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    return [node.id] + parts[::-1] if isinstance(node, ast.Name) else None


def _relative(name, module_parts):
    level = len(name) - len(name.lstrip("."))
    rest = [p for p in name[level:].split(".") if p]
    return (module_parts[: len(module_parts) - level] if level else []) + rest


def _imports(tree, module_parts):
    bound = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                parts = alias.name.split(".")
                yield node.lineno, parts
                bound[alias.asname or parts[0]] = parts if alias.asname else parts[:1]
        elif isinstance(node, ast.ImportFrom):
            base = module_parts[: len(module_parts) - node.level] if node.level else []
            base = base + (node.module.split(".") if node.module else [])
            yield node.lineno, base
            for alias in node.names:
                yield node.lineno, base + [alias.name]
                bound[alias.asname or alias.name] = base + [alias.name]
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute):
            path = _dotted(node)
            if path and path[0] in bound:
                yield node.lineno, bound[path[0]] + path[1:]
        elif isinstance(node, ast.Call):
            name = (_dotted(node.func) or [""])[-1]
            first = node.args[0] if node.args else None
            literal = first.value if isinstance(first, ast.Constant) and isinstance(first.value, str) else None
            if name in DYNAMIC:
                yield node.lineno, _relative(literal, module_parts) if literal is not None else None
            elif name in EVALS and literal is not None and "import" in literal:
                try:
                    yield from ((node.lineno, target) for _, target in _imports(ast.parse(literal), module_parts))
                except SyntaxError:
                    yield node.lineno, None


def main():
    out = []
    for item in json.load(sys.stdin)["files"]:
        try:
            with open(item["path"], "r", encoding="utf-8") as fh:
                tree = ast.parse(fh.read(), item["path"])
        except SyntaxError as exc:
            out.append({"syntax_error": exc.lineno})
            continue
        found = sorted(_imports(tree, item["module"]), key=lambda pair: pair[0])
        out.append({"imports": [[line, target] for line, target in found]})
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
