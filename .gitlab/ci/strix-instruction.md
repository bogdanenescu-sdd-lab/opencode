You are testing OpenCode, an AI coding agent. The first target is its source code. The second target is the same
version running as `opencode serve`, its HTTP API and web server, at @URL@.

The server uses HTTP basic authentication with the user name `opencode` and the password `@PASSWORD@`.

Threat model:

- A logged-in user is fully trusted. The API deliberately gives them a shell, file access and the agent's tools on the
  machine the server runs on. Running commands, reading or writing files, or starting processes after logging in is
  the product working as designed, not a finding.
- The server is meant to be reachable only by its owner. Look for ways in without the password or around it: missing
  or bypassable authentication on any route (HTTP and WebSocket), weak password or cookie handling, cross-origin
  access (CORS), cross-site request forgery, DNS rebinding, path traversal or file access outside what a route should
  serve, request smuggling, and denial of service by an unauthenticated client.
- Also report code that would let content the agent reads (a web page, a file, a tool result) take actions the user
  did not allow, and secrets written to logs or responses.

Constraints:

- No model provider is configured and the server refuses every provider, so prompts will not produce answers. Do not
  try to make it reach the internet.
- Test only the two targets above. Do not scan other hosts or networks.
