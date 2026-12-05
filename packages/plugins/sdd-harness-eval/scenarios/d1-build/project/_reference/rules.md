<!-- Always-on rules of this project (rendered into every attempt). Topic rules live in _reference/rules/. -->
1. Work in vertical slices: one package per feature holds its logic, its adapters and its tests' subject; a feature
   package never imports another feature package. Shared code lives in a package named `shared`.
2. Inside a feature, pure logic (no I/O, no framework) is separate from the code that talks to files, networks or
   databases; the pure part never imports the other.
3. Standard library first. A new dependency is pinned to an exact version.
4. Type hints on every public function; no bare `except`; no mutable default arguments.
5. No secrets, credentials or personal data in code, tests, logs or fixtures. Validate input at the boundary.
