# @directive-run/optimistic changelog

## 1.0.0

### Major Changes

- [#495](https://github.com/directive-run/directive/pull/495) [`8df35ee`](https://github.com/directive-run/directive/commit/8df35eea55b1b85534b753151cd230cc7f00962e) Thanks [@jasoncomes](https://github.com/jasoncomes)! - `@directive-run/optimistic` now runs on Directive 2.0 and needs
  `@directive-run/core` 2.0 (peer range `^2.0.0`). Upgrade both together.

  What you change: nothing in your optimistic code. It needs no extra part on the
  system it runs on.

## 0.2.3

### Patch Changes

- [#178](https://github.com/directive-run/directive/pull/178) [`ae6fdc0`](https://github.com/directive-run/directive/commit/ae6fdc086015286f251e002ec45cfc91957b9cda) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Package metadata: each export now declares types per condition (`.d.cts` for `require`), so CommonJS consumers get CommonJS type declarations instead of the ESM ones. The repository URL now uses the `git+https://…git` form. No runtime change.

## 0.2.2

### Patch Changes

- [`3a86db7`](https://github.com/directive-run/directive/commit/3a86db7a9ff55cff81150eadc766ae3ca47e5790) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Bump `vitest` to `^3.2.6` across every package that pins it directly, closing GHSA-9crc-q9x8-hgqq (arbitrary file read via Vitest's UI server prior to 3.2.6). Dev-dependency only — no runtime code ships to consumers changes. The full workspace test suite (5,383 tests across 195 files) runs green on 3.2.7.

  Per-package `test` scripts now delegate to the workspace root (`cd ../.. && vitest run packages/<name>/`) to match Vitest 3's cwd-relative `include` resolution.

## 0.2.1

### Patch Changes

- [`0c2d306`](https://github.com/directive-run/directive/commit/0c2d30637d854098286980309a00f2152c9997d4) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Repair two README examples that didn't compile.

  `withOptimistic<F>` is a single-generic curried helper, but two worked examples in the cancel-supersession layering section called `withOptimistic<Facts, "draft">(["draft"])(...)`. The second generic was a leftover from an older two-arg shape — copy-paste produced an "Expected 1 type argument, got 2" compile error. Dropped to `withOptimistic<Facts>` so the example matches the function's actual signature.

  No code changes.

## 0.2.0

### Minor Changes

- [`2c613ba`](https://github.com/directive-run/directive/commit/2c613bae5aab8bf0d922833ec3e6f13e5ceacdcc) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Add `withOptimisticHandlers` for batch-wrapping a `defineMutator` handler map.

  Wrapping every handler in a mutator config with `withOptimistic(...)`
  individually means an extra layer of nesting at every callsite.
  `withOptimisticHandlers` takes a partial per-handler key map and a handler
  map, returns the same-shape map with the listed handlers wrapped:

  ```ts
  import { defineMutator } from "@directive-run/mutator";
  import { withOptimisticHandlers } from "@directive-run/optimistic";

  const handlers = withOptimisticHandlers<typeof raw, Facts>(
    {
      saveDraft: ["draft"],
      publish: ["draft", "published"],
    },
    raw
  );

  const mut = defineMutator<Muts, Facts>(handlers);
  ```

  Listed handlers are wrapped with `withOptimistic(keys)`; omitted entries
  (and entries with an empty key array) are returned by identity so a
  `=== handlers.x` check stays sound. Apply this before any outer
  `cancellable()` so a supersede-abort doesn't trip the rollback.

## 0.1.0 – 2026-04-29

Initial release.

### Added

- `createSnapshot(facts, keys)` – captures the current values of selected
  fact keys; returns a `restore` function that writes them back. Deep
  clone via `structuredClone` (Node 17+ / modern browsers). On clone
  failure (function, DOM node, non-cloneable shape) throws a typed
  `OptimisticCloneError` with the offending key – no silent
  corruption. Capture is atomic: if any single key throws, no
  partial-snapshot state leaks to the caller.
- `OptimisticCloneError` – thrown when a fact value cannot be
  snapshotted; carries the key + cause.
- `withOptimistic<F>(keys)(handler)` – curried higher-order helper
  that wraps a handler with snapshot + automatic rollback on uncaught
  throw. The two-call shape lets TypeScript infer the keys array
  against `keyof F` so typos become compile errors.
  Composes with `@directive-run/mutator` for full optimistic-UI flows.

### Scope (intentional)

- Resolver-scope only. Not a system-wide transaction primitive. Not a
  cross-module rollback. Not a replay-undo.
- Relies on `structuredClone` availability (Node 17+ / modern
  browsers). Facts that violate Directive's JSON-roundtrippable
  contract trigger a loud `OptimisticCloneError` rather than silent
  mis-restore.

### Why the 0.x version

The API surface (HOC vs context-method vs explicit createSnapshot) needs
≥3 external consumers before settling. v1.0 ships when the wrapper
shape is validated by real-world use.
