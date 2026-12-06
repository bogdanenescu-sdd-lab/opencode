---
kinds: [ui]
paths: ["**/*.tsx"]
---
The web UI is React with TypeScript, built by Vite, in the folder the stack's rules name; the paths below are inside
it.
1. A feature folder `src/features/<slice>` holds its components, hooks, API client and tests. It imports only from
   itself and `src/shared`.
2. Components are functions with typed props; no `any`, no `@ts-ignore`. Server state goes through the feature's API
   client; components do not call `fetch` themselves.
3. Every form validates before submit and shows the server's problem response; never trust client validation alone.
4. Never render HTML from data (`dangerouslySetInnerHTML`); never store tokens in `localStorage`.
5. Accessible by default: labels for inputs, buttons for actions, keyboard reachable, visible focus.
6. Tests: Vitest + Testing Library next to the component (`*.test.tsx`), asserting what the user sees. Flows across
   pages: Playwright in `e2e/<slice>/*.spec.ts`. Vitest writes lcov coverage.
7. `npm run check` must pass: type check, lint, unit tests and the dependency-cruiser boundary check.
