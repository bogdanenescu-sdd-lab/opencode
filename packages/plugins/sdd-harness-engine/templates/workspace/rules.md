<!-- The rules every attempt needs, whatever it works on. They are rendered into the standing instructions of every
     attempt, so keep them few, numbered and checkable. Rules for one kind of work (UI, database, ...) go into
     _reference/rules/<topic>.md with a front-matter selector and are loaded only for matching tasks.
     Business requirements do NOT go here; they live in 01_requirements/ and 02_specs/. -->
1. Work in vertical slices: one feature folder holds everything of that feature; a slice never reaches into another.
2. Dependencies point inwards: domain logic knows no framework, database or transport.
3. Every behaviour has a test that fails without it.
4. No secrets, credentials or personal data in code, tests, logs or fixtures.
5. Validate every input at the boundary; never build queries or commands by concatenating input.
