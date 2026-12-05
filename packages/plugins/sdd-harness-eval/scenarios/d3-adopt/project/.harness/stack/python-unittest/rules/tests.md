---
kinds: [test-first, implement, integration]
paths: ["tests/**"]
---
1. One behaviour per test method, named `test_<condition>_<expected>`.
2. Tests use `unittest` only and need no network, clock or random source; pass those in as arguments or fakes.
3. Assert on results, not on implementation details; a test that cannot fail is not a test.
