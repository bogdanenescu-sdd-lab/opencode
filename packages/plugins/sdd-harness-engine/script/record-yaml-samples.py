"""Records what PyYAML's safe_dump(sort_keys=False, allow_unicode=True) writes for data like a backlog overlay, so
the port's emitter (src/pyyaml.ts) can be compared with it byte for byte.

    PYTHONPATH=<site-packages with PyYAML> python3 script/record-yaml-samples.py

Writes test/fixtures/yaml-dump/samples.json: [{data, shared, expected}]. A value "$ref:NAME" stands for the object
shared[NAME], the same object at every place it appears, which is what makes PyYAML write an anchor.
"""
import json
import os

import yaml

HERE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "yaml-dump"))
LONG = "word " * 30
TEXTS = [
    "plain text", "a: b", "key:value", "- dash", "-dash", "# hash", "a #b", "a#b", "'quoted'", 'say "hi"', "it's",
    "[x]", "{y}", "x, y", "?", "? q", ":", "&anchor", "*alias", "!tag", "|pipe", ">fold", "%pct", "@at", "`tick",
    "", " ", " leading", "trailing ", "line\n", "two\nlines", "a\n\nb", "\nstarts", "ends\n\n", "tab\tin",
    "yes", "No", "on", "OFF", "true", "Null", "~", "1", "-12", "1.5", "1e5", "1.5e+3", "0x1F", "0o17", "017", "0b101",
    "1:20", ".inf", ".NaN", "2026-12-05", "2026-12-05 10:00:00", "=", "<<", "é and ü", "emoji 😀", "\x07bell",
    "﻿bom", "nbsp here", "---", "...", "--- x", LONG.strip(), LONG, "a" * 100, ("aaaa " * 20) + "\nnext",
    "x" * 70 + " " + "y" * 30 + " z", "quote's " * 15, '"double" ' * 12, "div(a, b) returns the whole quotient.\n",
    "multi\nline with ' quote\n", "line  two  spaces", "ends with space \n", "tab\nafter\tbreak",
]


def main():
    samples = [{"data": {"value": text}, "shared": {}} for text in TEXTS]
    samples += [{"data": [text], "shared": {}} for text in TEXTS[:20]]
    samples += [
        {"data": {"n": 1, "f": 1.5, "neg": -3, "t": True, "f2": False, "none": None}, "shared": {}},
        {"data": {"empty_list": [], "empty_map": {}, "nested": {"a": [1, [2, 3], {"b": []}]}}, "shared": {}},
        {"data": [[1, 2], [], {}, [[]], {"k": [{"x": 1}, {"y": [1]}]}], "shared": {}},
        {"data": {"tasks": [{"id": "T.1", "locked": "$ref:L", "gates": "$ref:G"}, {"id": "T.2", "locked": "$ref:L", "gates": "$ref:G"}]},
         "shared": {"L": [], "G": ["scope", "tests"]}},
        {"data": {"a": "$ref:M", "b": "$ref:M", "c": ["$ref:M"]}, "shared": {"M": {"k": "v"}}},
        {"data": {"overlay": {"tasks": [
            {"id": "CAL-05.1", "title": "Divide whole numbers", "phase": 1, "kind": "implement",
             "goal": "div(a, b) returns the whole quotient.\n", "acceptance": ["div(6, 3) returns 2"], "covers": [1],
             "paths": ["div.py", "tests/test_div.py"], "locked": "$ref:A", "spec": "$ref:B", "reqs": "$ref:C",
             "gates": "$ref:D", "tests": "test_div*.py", "min_tests": 1, "deps": [], "parent": "CAL-05",
             "priority": 50, "max_turns": 40, "splittable": False},
            {"id": "CAL-05.2", "title": "Refuse division by zero", "phase": 1, "kind": "implement",
             "goal": "div(a, 0) raises ValueError.\n", "acceptance": ["div(1, 0) raises ValueError"], "covers": [2],
             "paths": ["div.py", "tests/test_div_zero.py"], "locked": "$ref:A", "spec": "$ref:B", "reqs": "$ref:C",
             "gates": "$ref:D", "tests": "test_div*.py", "min_tests": 1, "deps": ["CAL-05.1"], "parent": "CAL-05",
             "priority": 50, "max_turns": 40, "splittable": False}]}},
         "shared": {"A": [], "B": [], "C": [], "D": ["scope", "locked", "nostub", "size", "secrets", "pinned", "hastests", "tests"]}},
    ]
    for sample in samples:
        sample["expected"] = yaml.safe_dump(build(sample["data"], sample["shared"]), sort_keys=False, allow_unicode=True)
    os.makedirs(HERE, exist_ok=True)
    with open(os.path.join(HERE, "samples.json"), "w", encoding="utf-8") as fh:
        json.dump(samples, fh, indent=1, ensure_ascii=False)
        fh.write("\n")
    print(len(samples), "samples")


def build(value, shared, made=None):
    made = {} if made is None else made
    if isinstance(value, str) and value.startswith("$ref:"):
        name = value[5:]
        if name not in made:
            made[name] = build(shared[name], shared, made)
        return made[name]
    if isinstance(value, list):
        return [build(item, shared, made) for item in value]
    if isinstance(value, dict):
        return {key: build(item, shared, made) for key, item in value.items()}
    return value


if __name__ == "__main__":
    main()
