import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

// D1's hidden tests (EV-2) decide the real-model evaluation's pass rate, so they must pass on a correct calculator
// and fail, one module at a time, where the code is missing.
const HIDDEN = path.join(import.meta.dir, "..", "real", "d1", "hidden")

describe("D1 hidden tests", () => {
  test("all pass on a correct calculator", () => {
    expect(run(calculator())).toEqual({ total: 10, failed: 0 })
  })

  test("a missing module fails only its own tests", () => {
    const project = mkdtempSync(path.join(tmpdir(), "d1-partial-"))
    writeFileSync(path.join(project, "calc.py"), "def add(a, b):\n    return a + b\n")
    expect(run(project)).toEqual({ total: 10, failed: 8 })
  })

  test("division that returns instead of raising fails its two tests", () => {
    expect(run(calculator({ "div.py": "def div(a, b):\n    return a / b if b else 0\n" }))).toEqual({
      total: 10,
      failed: 2,
    })
  })
})

/** A correct D1 calculator in a new folder, with some modules replaced. */
function calculator(replace: Record<string, string> = {}) {
  const project = mkdtempSync(path.join(tmpdir(), "d1-calculator-"))
  const modules: Record<string, string> = {
    "calc.py": "def add(a, b):\n    return a + b\n",
    "sub.py": "def sub(a, b):\n    return a - b\n",
    "mul.py": "def mul(a, b):\n    return a * b\n",
    "div.py": 'def div(a, b):\n    if b == 0:\n        raise ValueError("division by zero")\n    return a / b\n',
    "power.py": "def pow2(a, b):\n    return a ** b\n",
    ...replace,
  }
  for (const [file, text] of Object.entries(modules)) writeFileSync(path.join(project, file), text)
  return project
}

function run(project: string) {
  const done = Bun.spawnSync(["python3", "-m", "unittest", "discover", "-s", ".", "-p", "test_hidden.py"], {
    cwd: HIDDEN,
    env: { PATH: process.env.PATH ?? "", PYTHONPATH: project, PYTHONDONTWRITEBYTECODE: "1" },
  })
  const text = done.stderr.toString()
  return {
    total: Number(/Ran (\d+) test/.exec(text)?.[1] ?? 0),
    failed: [/failures=(\d+)/, /errors=(\d+)/].reduce((sum, pattern) => sum + Number(pattern.exec(text)?.[1] ?? 0), 0),
  }
}
