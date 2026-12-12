---
"@directive-run/sandbox": minor
"@directive-run/mcp": minor
---

Snippets now run on Directive 2.0: `runInSandbox`, and the MCP server's
`run_in_sandbox` tool, load `@directive-run/core` 2.0.

What you change: write snippets with the 2.0 imports. An optional part comes
from its own subpath and is passed to `createSystem`, for example
`createSystem({ module, history: history() })` with `history` from
`@directive-run/core/history`. The sandbox accepts these subpath imports. To
convert a 1.x snippet, run `npx @directive-run/cli migrate 2` over it.
