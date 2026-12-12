---
"@directive-run/ai": major
---

`@directive-run/ai` now runs on Directive 2.0 and needs `@directive-run/core`
2.0 (peer range `^2.0.0`).

What you change:

- `attachSourcesToOtel(system, ...)` reads source events through
  `system.observe()`, which 2.0 only has when you ask for it. Build that system
  with `observe: observe()` (import `observe` from
  `@directive-run/core/observe`). Without it the call throws an error with code
  `E_FEATURE_MISSING` that names the import.

What stays the same: the orchestrator options. `debug: true` still records the
debug timeline and makes `checkpoint()` and `restore()` work, and they still
throw the same "requires history" error without it. `metaContext: true` still
adds your system's meta to the agent's instructions. The orchestrators add the
parts of the engine these options need, and only when you turn the option on.
