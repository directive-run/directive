---
"@directive-run/timeline": major
---

`@directive-run/timeline` now runs on Directive 2.0 and needs
`@directive-run/core` 2.0 (peer range `^2.0.0`).

What you change:

- `recordTimeline(system, ...)` and `withTimeline(id, system, ...)` record
  through `system.observe()`, which 2.0 only has when you ask for it. Build that
  system with `observe: observe()` (import `observe` from
  `@directive-run/core/observe`). Without it the call throws an error with code
  `E_FEATURE_MISSING` that names the import.

What stays the same: `replayTimeline` and `bisectTimeline` need no extra part
on the systems they replay into.
