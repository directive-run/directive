---
"@directive-run/ai": major
---

`@directive-run/ai` now runs on Directive 2.0 and needs `@directive-run/core`
2.0 (peer range `^2.0.0`).

What you change, on a system you build yourself:

- `attachSourcesToOtel(system, ...)` reads source events through
  `system.observe()`, which 2.0 only has when you ask for it. Build that system
  with `observe: observe()` (import `observe` from
  `@directive-run/core/observe`). Without it the call throws an error with code
  `E_FEATURE_MISSING` that names the import.
- `createFactPIIGuardrail()` finds pii-tagged facts through the system's
  `meta()` part. Build the system with `meta: meta()` (import `meta` from
  `@directive-run/core/meta`). Without it the guardrail throws an error with
  code `E_FEATURE_MISSING` that names `meta()` when the system starts. Before,
  it let writes through unredacted with no error. Directive logs a plugin's
  start-up error as `[Directive] Plugin error:` and keeps running, so watch the
  console.
  When you pass the guardrail in an orchestrator's `plugins`, the orchestrator
  installs `meta()` in the system it builds, so you do not pass `meta()`.
  The multi-agent orchestrator's facts carry no `pii` tag, so there the
  guardrail screens nothing unless you list keys in `includeKeys`. An agent's
  output is kept under `<agent>::__agent`. When the guardrail starts with no
  tagged fact and no `includeKeys`, it logs one `this guardrail screens
  nothing` warning.
- The guardrail's `guardrail.blocked` events reach subscribers only through
  `system.observe()`. To receive them, also pass `observe: observe()`. Without
  it they are not delivered; your `onBlocked` callback still runs.

What stays the same: the orchestrator options. `debug: true` still records the
debug timeline and makes `checkpoint()` and `restore()` work, and they still
throw the same "requires history" error without it. `metaContext: true` still
adds your system's meta to the agent's instructions. The orchestrators add the
parts of the engine these options need, and only when you turn the option on.
