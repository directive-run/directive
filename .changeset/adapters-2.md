---
"@directive-run/react": major
"@directive-run/vue": major
"@directive-run/svelte": major
"@directive-run/solid": major
"@directive-run/lit": major
---

The React, Vue, Svelte, Solid and Lit adapters now need `@directive-run/core`
2.0 and `@directive-run/query` 2.0 (peer ranges `^2.0.0`). If you are staying
on core 1.x, stay on adapter 1.x.

What you change:

- The `history` and `trace` options of `useDirective`, `useDirectiveRef`,
  Lit's `ModuleController` and `HydrationController.createSystem` take the
  values of `history()` from `@directive-run/core/history` and `trace()`
  from `@directive-run/core/trace`, as `createSystem` does. For example
  `useDirective(mod, { history: history({ maxSnapshots: 50 }) })` instead of
  `{ history: { maxSnapshots: 50 } }`. The adapters pass them to
  `createSystem` as given and add no part you did not ask for.
- These read the system's inspection, so the system you pass them must be
  built with `inspect: inspect()` from `@directive-run/core/inspect`:
  `useInspect` and `useConstraintStatus` (React, Vue, Svelte, Solid), Svelte's
  `createInspectStore`, and Lit's `InspectController`,
  `ConstraintStatusController`, `createInspect` and `createConstraintStatus`.
  Without it they throw an error that names the import.
- `useHistory` (and Lit's `HistoryController`) still return `null` when the
  system has no `history()`.

`npx @directive-run/cli migrate 2` rewrites `history` and `trace` options
written as literals. It adds `inspect()` for `useInspect`, but not yet for the
other calls listed above, so add it there by hand.
