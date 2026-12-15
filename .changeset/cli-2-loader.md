---
"@directive-run/cli": major
---

The CLI reads Directive 2.0 systems.

- `directive replay` and `loadSystem()` now load a 2.0 system built without the
  inspect part. Before, any such system failed to load with "inspect is not
  configured", even for `replay`, which never calls `inspect()`.
- `directive inspect`, `explain` and `graph` call `system.inspect()`, so the
  file's system must be built with `inspect: inspect()` (import `inspect` from
  `@directive-run/core/inspect`). Without it the command stops with core's
  "inspect is not configured" error, which names the import to add.
- The Claude Code rules file that `directive ai-rules` writes shows the 2.0
  forms: a resolver's batching is `batch: batch({ ... })` with `batch` from
  `@directive-run/core/batch`, and `system.inspect()` needs `inspect()`.
