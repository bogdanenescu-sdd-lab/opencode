"""D1's hidden acceptance tests (EV-2). The model never sees them: they stay outside the project and run against its
final code after the build. They check what each task's acceptance criteria say, plus ordinary cases those criteria
imply, so a build that only satisfies the literal examples doesn't pass them all. Each module is tested on its own,
so a missing file costs only its own tests."""

import importlib
import unittest


def function(module, name):
    return getattr(importlib.import_module(module), name)


class Addition(unittest.TestCase):
    def test_examples(self):
        add = function("calc", "add")
        self.assertEqual(add(1, 2), 3)
        self.assertEqual(add(-1, 1), 0)

    def test_other_numbers(self):
        add = function("calc", "add")
        self.assertEqual(add(0, 0), 0)
        self.assertEqual(add(-2, -3), -5)
        self.assertAlmostEqual(add(2.5, 0.25), 2.75)


class Subtraction(unittest.TestCase):
    def test_examples(self):
        self.assertEqual(function("sub", "sub")(3, 1), 2)

    def test_other_numbers(self):
        sub = function("sub", "sub")
        self.assertEqual(sub(1, 3), -2)
        self.assertEqual(sub(-1, -1), 0)
        self.assertAlmostEqual(sub(1.5, 0.25), 1.25)


class Multiplication(unittest.TestCase):
    def test_examples(self):
        self.assertEqual(function("mul", "mul")(2, 3), 6)

    def test_other_numbers(self):
        mul = function("mul", "mul")
        self.assertEqual(mul(0, 5), 0)
        self.assertEqual(mul(-2, 3), -6)
        self.assertAlmostEqual(mul(0.5, 4), 2.0)


class Division(unittest.TestCase):
    def test_examples(self):
        div = function("div", "div")
        self.assertEqual(div(6, 3), 2)
        with self.assertRaises(ValueError):
            div(1, 0)

    def test_other_numbers(self):
        div = function("div", "div")
        self.assertEqual(div(-6, 3), -2)
        self.assertAlmostEqual(div(7, 2), 3.5)
        with self.assertRaises(ValueError):
            div(0, 0)


class Power(unittest.TestCase):
    def test_examples(self):
        self.assertEqual(function("power", "pow2")(2, 3), 8)

    def test_other_numbers(self):
        pow2 = function("power", "pow2")
        self.assertEqual(pow2(3, 2), 9)
        self.assertEqual(pow2(5, 0), 1)
        self.assertEqual(pow2(-2, 3), -8)


if __name__ == "__main__":
    unittest.main()
