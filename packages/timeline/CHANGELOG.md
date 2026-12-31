# @directive-run/timeline changelog

## 1.0.0

### Major Changes

- [#495](https://github.com/directive-run/directive/pull/495) [`8df35ee`](https://github.com/directive-run/directive/commit/8df35eea55b1b85534b753151cd230cc7f00962e) Thanks [@jasoncomes](https://github.com/jasoncomes)! - `@directive-run/timeline` now runs on Directive 2.0 and needs
  `@directive-run/core` 2.0 (peer range `^2.0.0`).

  What you change:

  - `recordTimeline(system, ...)` and `withTimeline(id, system, ...)` record
    through `system.observe()`, which 2.0 only has when you ask for it. Build that
    system with `observe: observe()` (import `observe` from
    `@directive-run/core/observe`). Without it the call throws an error with code
    `E_FEATURE_MISSING` that names the import.

  What stays the same: `replayTimeline` and `bisectTimeline` need no extra part
  on the systems they replay into.

## 0.4.1

### Patch Changes

- [#178](https://github.com/directive-run/directive/pull/178) [`ae6fdc0`](https://github.com/directive-run/directive/commit/ae6fdc086015286f251e002ec45cfc91957b9cda) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Package metadata: each export now declares types per condition (`.d.cts` for `require`), so CommonJS consumers get CommonJS type declarations instead of the ESM ones. The repository URL now uses the `git+https://…git` form. No runtime change.

## 0.4.0

### Minor Changes

- [`5aa8e67`](https://github.com/directive-run/directive/commit/5aa8e67613754d764fbc60eff326ac5040488fb3) Thanks [@jasoncomes](https://github.com/jasoncomes)! - **A write made inside `system.batch()` now reaches `system.observe()`.** It did
  not before. The bridge behind `observe()` implemented the single-write plugin
  hook and not the batched one, so the audit ledger — and anything else observing
  — recorded an unwrapped write and missed the identical wrapped one.

  That is not a corner of the API. Event handlers, effects, resolvers before their
  first `await`, `initialFacts`, `hydrate` and every history navigation write
  through a batch, so most of the writes a running system makes were arriving on
  the path that recorded nothing. Wrapping a write in a batch was enough to keep
  it out of the record entirely, while the plain write beside it was captured in
  full.

  **Each key gets one entry per batch**, carrying the value it held before the
  batch and the value it holds after — not one entry per write. A body that writes
  one key in a loop produces one entry: a hundred thousand writes to a single key
  in one batch coalesce to a single row. The cost, which matters if you are
  auditing rather than debugging, is that a value a fact held _only inside_ a
  batch is not recorded. Write a value and overwrite it before the batch closes
  and the entry describes the first-to-last transition with nothing in between. If
  you need every intermediate value, do not batch those writes.

  **Every `fact.change` now carries an `origin`**: `"authored"` when your program
  made the write, `"restore"` when a history navigation replayed it, `"hydrate"`
  when stored state was loaded in through `hydrate`, `initialFacts` or
  `system.restore`. It is stamped against each write as it is made rather than
  read from a flag when the batch is reported — a batch can hold writes of more
  than one origin, and one label taken at the end describes neither. Select on it
  in the query (`ledger.query({ kind: "fact.change", origin: "authored" })`)
  rather than filtering the result, because `query()` stops at `limit` before your
  filter runs.

  `origin` says how a write arrived, not whether to trust it. `"authored"` means
  only that the write did not come through a replay or hydration door.

  **`@directive-run/timeline`** marks non-authored frames in rendered output and
  no longer re-dispatches them during `replayTimeline` — a timeline containing an
  undo used to replay as two mutations where the user made one. `toMutate` counts
  authored frames only. Timelines recorded before this release replay unchanged.
  Its peer range on core moves to `^1.32.0`, since it now reads `origin`.

  **Migration.** Expect more entries: on a workload of a hundred event dispatches
  touching three facts each, ledger entries go from 102 to 405, and a system's
  opening state now appears because `init` writes through a batch.
  On the default in-memory sink — 10,000 entries — that rotates roughly four times
  sooner, so size your sink for your write rate. Truncation markers share that
  capacity: a steadily overflowing sink writes one marker per real entry, so ask
  for about twice what you intend to keep. Anything asserting ledger row
  counts in tests or dashboards will see different numbers. Ledger entries now
  stamp `schemaVersion: 2`; entries written under 1 still verify, because the
  version is part of what each entry is hashed over, and they answer
  `origin: "authored"` to a query, since replayed writes could not be recorded
  under that schema.

  **One type-level break.** `origin` is required on `FactChange` and on the
  `fact.change` member of `ObservationEvent`. Reading either is unaffected —
  every event the runtime emits carries the field — but code that _constructs_
  one in TypeScript, which in practice means plugin test fixtures and synthetic
  timelines, needs the property added. It is required rather than optional
  deliberately: a predicate that reads a missing field as "the program did it" is
  the failure this field exists to prevent. `@directive-run/timeline` keeps it
  optional on its serialized wire format, so timelines recorded before this
  release still load.

  **The ledger holds up better under someone trying to make it lie.** A sink that
  refuses an entry no longer breaks the chain behind it — the entry never landed,
  so nothing chains to it, and a new `onWriteError` option says which entry was
  lost instead of leaving it to a console line inside a plugin-manager catch.
  Truncation markers carry the same in-module sentinel tombstones do, so an
  appended marker cannot make a hand-trimmed prefix read as routine rotation. An
  entry claiming the current schema with no `origin` answers no origin query,
  rather than passing as one the program made. And an `erase()` filter is checked
  against the values `origin` can hold before any of it is copied into the
  permanent, frozen marker — a filter can arrive from a request body, and that
  marker is the record of the erasure.

  `verify()` also reports two things it used to pass over in silence.
  `missingSeqCount` and `missingSeqs` name a gap left by an entry the sink
  refused — the chain closes over one so a single failure does not condemn the
  whole record, but the gap is no longer silent. And `marksChecked` says whether
  the provenance of erasure tombstones and truncation markers could be checked at
  all: the runtime records which entries it wrote in memory, off the entries
  themselves, so a ledger reloaded from an export reports `false`, as does any
  sink that does not hand back the same object it was given. It is always present
  rather than optional, because a caller checking `valid` alone should not be able
  to miss it.

  **Two changes to what `verify()` returns.** An erasure tombstone the runtime did
  not write is now named in `unmarkedTombstoneSeqs` rather than returning
  `valid: false`. The mark that distinguishes one is held in memory against the
  entry object, so it does not survive being stored — which means an honest record
  that has been anywhere looks identical to a forged one. Deciding a verdict on it
  was tried in both directions and each accused an honest ledger: once every sink
  that persists anything, once every restart from an export. Tampering with an
  entry's contents still breaks the chain and still returns `valid: false`. And an
  entry written under an unknown `hashAlgo` returns an invalid verdict naming it,
  instead of throwing — an auditor asking whether a record is intact should get an
  answer.

  **A ledger built over a sink that already holds entries continues them.** It
  used to begin its numbering and its chain from nothing, so a process restarting
  onto its own store broke the record at exactly the point it came back up.

  None of this makes the in-memory sink evidentiary. The chain is unkeyed, so
  anyone who can reach the buffer can recompute it; it detects accident and
  in-process mutation, not an adversary holding your storage. `system.restore()`
  is public and files its writes as `hydrate`, so a caller can choose that label
  for their own writes — which is why `origin` says how a write arrived and never
  whether to trust it.

  **A rotated ledger no longer reports itself tampered.** Once a bounded sink
  fills, it drops its oldest entries — ordinary operation — but `verify()` began
  every walk at the genesis hash, so the first link failed the moment the head
  rotated out and a healthy ledger returned `valid: false` for the rest of its
  life. It now starts from the surviving window and reports `windowStartSeq` on
  the valid arm; a gap after that point is still a break. Two defects underneath
  it are fixed too: an entry's hash is recorded before it is written, so a
  truncation marker emitted from inside the write no longer shares a `prevHash`
  with the entry that caused it, and drop counts now include the entry displaced
  by the marker itself — the count was short by half. This is pre-existing, and it
  is in this release because recording batched writes makes rotation roughly four
  times more frequent.

## 0.3.4

### Patch Changes

- [`3a86db7`](https://github.com/directive-run/directive/commit/3a86db7a9ff55cff81150eadc766ae3ca47e5790) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Bump `vitest` to `^3.2.6` across every package that pins it directly, closing GHSA-9crc-q9x8-hgqq (arbitrary file read via Vitest's UI server prior to 3.2.6). Dev-dependency only — no runtime code ships to consumers changes. The full workspace test suite (5,383 tests across 195 files) runs green on 3.2.7.

  Per-package `test` scripts now delegate to the workspace root (`cd ../.. && vitest run packages/<name>/`) to match Vitest 3's cwd-relative `include` resolution.

## 0.3.3

### Patch Changes

- [`0c2d306`](https://github.com/directive-run/directive/commit/0c2d30637d854098286980309a00f2152c9997d4) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Surface "0 dispatched / N skipped" replay no-ops as a dev-mode warning, plus README cleanup.

  `replayTimeline(...)` returns `{ dispatched: 0, skipped: N, truncated: 0 }` when recorded frames don't match `isDispatchable()` — which today recognises only mutator-shape `pendingMutation` fact-change frames. Anyone replaying a non-mutator timeline saw the function return without dispatching anything and assumed it had silently no-op'd.

  When the call dispatched zero of >0 candidate frames and we're not in production, the package now emits one structured `console.warn` pointing at the `isDispatchable` source so the reader can see exactly which event shape is currently supported. Production builds stay silent so deployed replay loops don't spam logs.

  The behaviour itself is unchanged — the function returns the same `ReplayResult` shape.

  **README**: replaced four references to an undefined `flushAsync()` with `system.settle()` (the correct reconcile-wait primitive Directive ships).

## 0.3.2

### Patch Changes

- [#52](https://github.com/directive-run/directive/pull/52) [`099490d`](https://github.com/directive-run/directive/commit/099490dc9cb20d85369a69933ab26ef561822585) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Source primitive — hardening: dispatch ordering, drop telemetry, error truncation, AuditEntry coverage, timeline render

  Closes a second round of cross-cutting findings against the source primitive
  covering security, observability, privacy, and DX. All changes are additive
  on top of R5.

  **Engine — `emitDefinitionRegister("source", ...)` no longer leaks the live `def.attach` callback.**
  The privilege-change emission now hands plugins an opaque descriptor
  (`{ moduleId, meta }`) instead of the raw `SourceDef`. A malicious or buggy
  plugin receiving the live def could call `def.attach(...)` to install a
  parallel subscription bypassing the manager — the manager wouldn't track it,
  wouldn't tear it down at stop, and wouldn't surface it via `inspect()`. The
  descriptor exposes nothing callable; plugins that need to react beyond the
  attach/publish/detach hooks can subscribe to `system.observe()`.

  **Engine — emission order is now `register → attach`, matching constraints / resolvers / derivations / effects.**
  Previously `sourcesManager.registerDefinitions` ran before
  `emitDefinitionRegister("source", ...)`, so observers saw `source.attach`
  before `definition.register`. Audit replays and devtools timelines now read
  the source lifecycle in the same order as every other primitive.

  **Manager — counter bump + `onPublish` fire ONLY for engine-accepted publishes.**
  Pre-R6, `perSourcePublish` bumped `publishCount` + fired the `onPublish`
  plugin hook BEFORE invoking the engine's dispatch lambda. When the lambda
  silently rejected the publish (post-stop, BLOCKED_PROPS event name, empty /
  non-string name), telemetry and observers saw "publish happened" for events
  the engine swallowed. The dispatch lambda now returns a typed
  `SourceDispatchResult` so the manager can split accepted / rejected: accepted
  publishes bump `publishCount` + fire `onPublish`; rejected publishes bump
  `dropCount` + record `lastDropReason` instead.

  **`SystemInspection.sources[i]` gains `dropCount` / `lastDropReason` / `lastDropAt`.**
  Operators can now diagnose "publishes happening, nothing changing" without a
  custom plugin. The four drop reasons (`"post-destroy"`, `"post-stop"`,
  `"blocked-event-name"`, `"invalid-event-name"`) attribute each rejection to a
  specific guard. Closes the silent-block telemetry gap that let an attacker
  probe BLOCKED_PROPS / the `isRunning` guard invisibly.

  **Manager — error messages truncated at 256 characters.**
  A source whose `attach()` throws with a payload-embedded message
  (`throw new Error(\`bad row: ${JSON.stringify(piiRow)}\`)`) previously
landed the full payload in (a) `inspect().sources[i].lastError.message`,
(b) the audit ledger's `source.error`entry, and (c) the logging plugin's
error-level emission. R6 caps the message at a fixed length with a`[N chars truncated]`marker so the leak surface is bounded. Source authors
who need the full message in development can opt into a custom logging
plugin that captures the raw`Error` object.

  **Audit-ledger — `AuditEntry` discriminated union now includes `source.attach` / `source.detach` / `source.error`.**
  The R5 `AuditEntryKind` listed these, but the `AuditEntry` union didn't
  have matching arms — the `as AuditEntry` cast at `index.ts` masked the
  type hole. Consumers can now `entry.kind === "source.*"` narrow on
  `sourceId` / `moduleId` / `phase` / `error` without `as` escape hatches.

  **Manager — late-bind unsubscribe via direct assignment.**
  The R5 `Object.assign(attachedRecord, { unsubscribe })` was bypassing the
  `readonly unsubscribe` declaration on `AttachedSource`. Drop the `readonly`
  modifier to make the late-bind honest and remove the type-system lie.

  **Hot-path allocation — `emptyCounters()` is no longer allocated per publish.**
  `perSourcePublish` now relies on the counters entry being seeded at the top
  of `attachOne` (so publish-during-attach is also counted). At 1M publishes
  per tick the eliminated allocation removes ~1M small-object GC pressure.

  **Timeline — source.\* events now render with detail + color.**
  `@directive-run/timeline`'s `formatEventDetail` switch now has cases for
  `source.attach`, `source.publish`, `source.detach`, `source.error`. Pre-R6,
  the timeline showed bare `source.publish` with no module / id / event name.
  Also added `KIND_COLORS` entries (magenta for attach/detach, cyan for
  publish, red for error).

  **Docs — `system-api.md` documents `inspection.sources` + `attachedSourceCount`.**
  The R5 telemetry fields were the SystemInspection JSDoc but absent from the
  canonical knowledge doc. R6 lands the full schema reference.

  **Bundle gate — `packages/core/dist/index.js` added to `size-budgets.json` at 18 KB gz.**
  Current 14.7 KB gz leaves ~22% headroom. The largest package in the
  workspace was previously ungated; any future feature now lands measured.

  Three new regression tests cover the changes: drop telemetry on
  `inspect().sources`, `onPublish` only fires for accepted publishes, and
  `lastError.message` truncation at 256 chars. Sources test file goes from
  39 → 42; full core suite 2105 → 2108 passing.

## 0.3.1

### Patch Changes

- [`0a7326a`](https://github.com/directive-run/directive/commit/0a7326ad52e8c6123d78f1de30e881c8254d7ab6) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Subscription cleanup, atomic tag invalidation, louder matcher registration.

  Also includes a `@directive-run/vite-plugin-api-proxy` enhancement —
  new `cors?: boolean | CorsOptions` per-route option that wires up an
  opt-in OPTIONS preflight responder. The package is `"private": true`
  (not published to npm) so the bump is tracked only in this repo's
  internal history.

  - `@directive-run/query`: subscriptions whose `key()` returns `null` now
    reset both the in-memory prev-key bookkeeping and the resource state back
    to idle, so a future re-key to the same value establishes a fresh
    subscription (instead of the early-return skipping setup). Tag
    invalidation in `withQueries` now runs the "clear invalidated tags +
    fire each matching query trigger" sequence inside `$store.batch(...)`
    so a subscriber listening on both sides cannot observe a half-applied
    state.
  - `@directive-run/timeline`: matcher auto-registration emits a clear
    `console.warn` when `globalThis.__vitest_expect` isn't available
    instead of failing silently. The explicit `registerMatchers(expect)`
    path suppresses the duplicate warning. A new `isAutoRegistered()`
    helper lets tests assert the side-effect path took effect.

## 0.3.0

### Minor Changes

- [`ecc8378`](https://github.com/directive-run/directive/commit/ecc8378cc47876a9526a5827f83f3261890ee5f2) Thanks [@jasoncomes](https://github.com/jasoncomes)! - `directive bisect` – git-bisect for timelines

  Binary-search a recorded timeline for the first frame whose inclusion in the replay prefix flips a user-supplied assertion from passing to failing. The CLI surface mirrors `git bisect run`, but operates over `ObservationEvent` frames instead of git commits.

  Built on `replayTimeline()` and its determinism guarantees: bisect is a tiny binary-search loop over a primitive that already exists.

  **`bisectTimeline()` library API** (`@directive-run/timeline`):

  ```ts
  import { bisectTimeline, deserializeTimeline } from "@directive-run/timeline";

  const bad = deserializeTimeline(JSON.parse(prodErrorReportText));
  const result = await bisectTimeline(
    bad,
    () => {
      const sys = createSystem({ module: counterModule });
      sys.start();
      return sys;
    },
    (sys) => sys.facts.score >= 0
  );
  console.log(`first failing frame: #${result.firstFailingFrameIndex}`);
  ```

  Three failure modes are reported as discrete result fields rather than thrown errors, so the caller can branch deterministically:

  - `noFailureFound: true` – assertion passes after replaying the full timeline; nothing to bisect.
  - `failsOnEmptyReplay: true` – assertion fails on a freshly-started system before any frame replays; bug is in initialization.
  - `nonDeterministic: true` – two full-timeline replays produced different oracle verdicts; bisection refuses (returns early).

  Per-iteration cost is one full replay of `mid` frames. Iteration count is bounded by `2 + 1 + ceil(log2(N))` (determinism gate + empty probe + binary search). For a 10k-frame timeline that's ~14 iterations; for a 1k-frame timeline ~13.

  **`directive bisect` CLI** (`@directive-run/cli`):

  ```sh
  directive bisect bug-1234.json \
    --system test/bisect-system.ts \
    --assert 'facts.count >= 0'
  ```

  The `--system` file must export a _factory_ (a `createSystem` / `systemFactory` / default-export function returning a started Directive system) so bisect can instantiate a fresh hermetic system per midpoint replay. The `--assert` expression evaluates as a JS function body with `facts` and `system` in lexical scope. The CLI is a local-trust tool – don't relay these strings from untrusted callers.

  **11 new library tests** (timeline): happy path, frame-0 trigger, no-failure, fails-on-empty, non-determinism detection, O(log N) iteration bound, factory-freshness invariant, async factories/oracles, determinism-check disable, 1-frame, 0-frame.

  **10 new CLI tests** (cli): missing args, malformed JSON / assertion, factory-missing, full happy path with synthetic 4-frame timeline + JSON output, no-failure-found human output.

- [`189dee2`](https://github.com/directive-run/directive/commit/189dee240b97255f798df1b7a54e368a04460b5d) Thanks [@jasoncomes](https://github.com/jasoncomes)! - `directive timeline diff` – semantic causal-graph diff between two serialized timelines

  Not a textual JSON diff – a causal one. Reports per-category deltas (frame counts, constraint fires, mutation kinds, resolver runs, new errors) so a reviewer can see "Run B fired constraint `loadOnLoading` 3 extra times Run A didn't" without eyeballing a 4000-line diff.

  The diff vocabulary mirrors `@directive-run/timeline/matchers` inverted into reporters: where the matcher surface asserts `toFireConstraint(id, count)` / `toMutate(kind)` / `toResolveWithinMs(resolver)`, the diff surfaces the same buckets as count deltas. Same vocabulary, opposite direction.

  **`diffTimelines()` library API** (`@directive-run/timeline`):

  ```ts
  import { diffTimelines, deserializeTimeline } from "@directive-run/timeline";

  const a = deserializeTimeline(JSON.parse(goodJson));
  const b = deserializeTimeline(JSON.parse(badJson));
  const diff = diffTimelines(a, b);

  if (diff.identical) {
    // semantically same – no further work
  } else {
    for (const c of diff.constraintFires) {
      console.log(`'${c.id}': ${c.aCount} → ${c.bCount} (${c.delta})`);
    }
  }
  ```

  Result categories (only differing entries surface – identical ones are elided):

  - `constraintFires` – per-constraint `constraint.evaluate` count delta, sorted by descending |delta|.
  - `mutations` – per-mutation-kind dispatch count delta. Aligned with `replayTimeline`'s dispatchable filter (`pendingMutation` writes with `status: 'pending'` and a string `kind`).
  - `resolverRuns` – per-resolver `start` / `complete` / `error` axis counts.
  - `newErrors` – `constraint.error` / `resolver.error` / `effect.error` frames that appear on one side but not the other (or differ structurally at the same frame index).
  - `identical` – fast `true` if no category surfaced any difference.

  Defensive `safeStringify` guards the diff against unstringifiable error values (circular refs, BigInts, etc.) – diffing two timelines with hostile error payloads doesn't crash.

  **`directive timeline diff` CLI** (`@directive-run/cli`):

  ```sh
  directive timeline diff baseline.json regression.json
  # Exit 0 = identical, 2 = differences found, 1 = CLI argument error.

  directive timeline diff a.json b.json --json | jq .constraintFires
  ```

  Exit code 2 (not 0/1) so CI can distinguish "diff found differences" from "CLI failed to run." Suitable as a CI gate on PRs that change state-management code.

  Added test coverage for the library diff (identical timelines, constraint deltas, sort order, mutations, resolver runs, errors, lifecycle frames ignored, circular refs, same-shape error elision, two empty timelines) and the CLI (arg parsing, file errors, validation errors, identical exit 0, diverging exit 2, `--json` mode).

  Cascade-edge diff and Mermaid sequence-diagram emission are deferred to v0.2.

- [`0d8cae5`](https://github.com/directive-run/directive/commit/0d8cae57e7e9b28ecb64e98588458a264dbd06c1) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Production-readiness pass: better docs, cleaner types, and consistent semantics.

  No new commands; existing surfaces gain better docs, cleaner types, and consistent semantics.

  **Documentation:**

  - `@directive-run/timeline` README – replaces the outdated "v0.4 – diff mode (deferred)" roadmap with shipped reality. New "Serialize, replay, bisect, diff" section walks all four operational entry points end-to-end with library and CLI examples for each.
  - `@directive-run/cli` README – adds full sections for `directive replay`, `directive bisect` (with a security note for `--assert`), and `directive timeline diff` (with exit-code documentation).
  - `@directive-run/mutator` README – new "Recording cancellations for replay" section covers `recordReplayable()` end-to-end.

  **Type ergonomics:**

  - `BisectResult` now carries a `kind: 'found' | 'no-failure' | 'fails-on-empty' | 'non-deterministic'` discriminator. Consumers can `switch (result.kind)` for clean type-narrowed access instead of juggling three booleans plus an optional index. Legacy boolean fields stay populated for back-compat (marked `@deprecated`).

  **Exit-code consistency:**

  - `directive bisect` now exits `2` on a "standard hit" (located the first failing frame). Aligns with `directive timeline diff` (exit 2 = differences found), so CI gates can branch uniformly: `0 = clean, 1 = CLI error, 2 = problem found / refused`. Documented in the CLI README.

  **Docstring corrections:**

  - `recordReplayable()` JSDoc reframed: the function is a generic "call me when abort fires" hook. Pinning into facts is one use case; Sentry breadcrumbs, Redux logs, OpenTelemetry, and metrics are equally valid. Removes the misleading "pairs with timeline" framing that overstated the coupling.

### Patch Changes

- [`02d80c4`](https://github.com/directive-run/directive/commit/02d80c427c3c6b989765dcd99aa51d1aa3770b8b) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Security, correctness, and DX hardening for timeline replay, matchers, and the cancellable mutator HOC.

  ### Timeline (surface-compatible fixes)

  - **Spread-order RCE in `reconstructDispatch`.** `{ type: "MUTATE", ...next }` let an attacker-controlled `frames[i].event.next.type` field override the dispatch type. Untrusted production-error JSON could re-route every replayed event to an arbitrary handler. Fix: spread-then-set (`{ ...next, type: "MUTATE" }`).
  - **Frame-shape validation in `deserializeTimeline`.** Per-frame validation of `ts`/`event`/`event.type`. Untrusted JSON with malformed frames now produces precise `TypeError` rejections instead of crashing the replay loop with bare exceptions.
  - **Matcher iteration robustness.** All five matchers now filter `frames()` through `isWellFormedFrame` before iterating. Hostile input produces clean assertion failures instead of TypeErrors.
  - **Structural equality in `toReachInMs`.** Replaced `JSON.stringify` equality with `structuredEqual` – NaN/undefined/Infinity no longer produce false-positive matches.
  - **`maxFrames` cap on `replayTimeline`.** Default 100,000 frames; prevents unbounded synchronous loops on hostile JSON dumps.
  - **`replayTimeline` returns `ReplayResult`** (`{ dispatched, skipped, truncated }`) instead of `void`. Lets callers verify the replay actually re-dispatched events instead of silently no-op'ing on non-mutator systems. Breaking change vs v0.2 only in type signature; existing call sites that ignored the return value continue to work.
  - **`dispatchableOnly?: boolean`** is the new option name; `dispatchable?` is kept as a deprecated alias for v0.x compatibility. The original name read backwards ("dispatchable: true" sounded like "this thing IS dispatchable" not "filter to dispatchable").

  ### Mutator (additive Error subclasses)

  - **`CancelError` Error subclass for `signal.reason`.** New runtime carriers `CancelError`, `TimeoutCancelError`, `SupersededCancelError` ensure `signal.reason instanceof Error` checks succeed downstream. Plain-object reasons silently failed `fetch(url, {signal})` re-throw paths and `.catch(err => err instanceof Error)` filters in logging frameworks. The `CancelReason` type still works (Error subclasses expose the same `kind` field), so existing `signal.reason?.kind === 'superseded'` checks remain valid.
  - **Exported `cancelReason` factory** – `cancelReason.superseded()` and `cancelReason.timeout(afterMs)` produce typed Error subclasses. Single source of truth for both producers (cancellable internals) and consumers (handler abort observers).
  - **`cancelTimeout` cleanup error-shadowing fix.** A throwing `setTimeout`-cancel-handle (e.g. a hostile virtual clock) no longer replaces the original handler's exception. The cleanup is wrapped in try/catch.
  - **Peer dep tightened to `@directive-run/core@^1.3.0`.** `cancellable()`'s ergonomic test path imports `virtualClock` from core 1.3.0; consumers on 1.2.x would have hit a runtime error copying the README example.

- [`40d688e`](https://github.com/directive-run/directive/commit/40d688e0f1e60670f91e229762d25adb0879339e) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Security, architecture, and DX fixes for the timeline tooling.

  No new public APIs; type-narrowing only at consumer surfaces.

  **Security:**

  - `reconstructDispatch()` now strips own `__proto__` / `constructor` / `prototype` keys from hostile timeline JSON before re-spreading into a `MUTATE` dispatch. Defense-in-depth – `JSON.parse` already stores these as benign own properties (no prototype-slot manipulation), but downstream user handlers doing `Object.assign(target, event.payload)` could be misled. Stripping at the boundary is cheaper than auditing every consumer. Regression test added.

  **Architecture:**

  - `diffTimelines` errorKey no longer includes `frameIndex` – the same logical error appearing at shifted positions in two timelines was being double-reported as both `a-only` and `b-only`. Now keyed on `(kind, id, errorJson)` only; `frameIndex` is preserved on the surviving entries for locating. Regression test added.
  - The CLI no longer duplicates timeline types in `replay.ts` / `bisect.ts` / `timeline-diff.ts`. The lazy-import pattern is preserved exactly via `import type` (fully erased at compile time), and types are now single-sourced from `@directive-run/timeline`. Catches drift at compile time the next time timeline adds a field.
  - New `cli/src/lib/timeline-loader.ts` consolidates the three repeated lazy-import blocks into `loadTimelinePackage(verbose)`. The install-prompt error message is now single-sourced.

  **DX:**

  - `loadSystemFactory()` now detects the most common confusion ("user passed a started-instance file expecting bisect to work like replay") and emits a targeted error with a copy-pasteable wrapper. Also reminds users to call `sys.start()` in their factory if they forgot.
  - `directive bisect` `--assert` help text now carries an explicit security note: the expression is evaluated as JavaScript in the CLI process; only pass expressions from sources you trust.
  - `directive bisect --json` now emits `firstFailingFrameIndex: null` (not absent) when no specific frame is the trigger, so jq consumers can distinguish "fails before frame 0" from "frame 0 itself triggers."

  Type narrowing introduced by the `import type` cleanup surfaced three latent unknown-casts in CLI commands (`bisect.ts` factory, `replay.ts` system, `timeline-diff.ts` deserialized). All bridged with explicit casts at the runtime-checked boundary. No behavioral change.

  Planned follow-ups: a subpath split of `timeline/index.ts` into `/bisect` and `/diff` exports, a `BisectResult` discriminated-union refactor, README updates to all three packages, and a `recordReplayable` docstring reframing.

## 0.2.0

### Minor Changes

- [`ec72f5c`](https://github.com/directive-run/directive/commit/ec72f5c0a524ee6b2b0f60146e2fed73614caead) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Add `@directive-run/timeline/matchers` subpath – causal-graph vitest matchers

  Five matchers for asserting against the recorded `ObservationEvent` stream – not just final state. The same data the formatter renders and `replayTimeline` re-dispatches now powers test assertions.

  ```ts
  // vitest.setup.ts (or any test file)
  import "@directive-run/timeline/matchers";

  // In tests:
  expect(timeline).toReachInMs("status", "ready", 50); // fact reached value within budget
  expect(timeline).toFireConstraint("load", { times: 1 }); // exact fire count
  expect(timeline).toResolveWithinMs("initialLoader", 50); // resolver budget
  expect(timeline).toMutate("submit"); // mutator dispatch
  expect(timeline).not.toCascade(); // ≥2 constraints same reconcile
  ```

  **Surface:**

  - `./matchers` subpath with `import` / `require` / `types` exports.
  - Side-effect-on-import registration via `globalThis.__vitest_expect`; falls through to explicit `registerMatchers(expect)` when the side-effect path doesn't fire.
  - All 5 matchers exported as `matchers.X(timeline, ...)` for non-vitest call sites or custom assertion libraries.
  - TypeScript ambient-module declarations register `Vi.Assertion` / `Vi.AsymmetricMatchersContaining` so `.toReachInMs` etc. are typed inside `expect()` chains.

  **Scope notes:**

  - The pitched fluent API (`.toReachIn(N).ms(...)`) became flat (`.toReachInMs(key, value, ms)`) for cleaner vitest `expect.extend` integration. Functionality identical.
  - `toCascade()` v0.1 uses the heuristic "≥2 active constraints in one reconcile cycle". v0.2 will track caused-by edges from the `requirement.created` / `requirement.met` chain.

  14 new tests covering pass/fail/negation paths plus input validation.

- [`b63f4a9`](https://github.com/directive-run/directive/commit/b63f4a9403621b3da14915dcc612dafcecb8bdd6) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Add `serializeTimeline` + `deserializeTimeline` + `replayTimeline`

  Recorded timelines are now JSON-roundtrippable and replayable against a fresh system – the substrate for "production error JSON → auto-derived vitest test file."

  **New exports:**

  - `serializeTimeline(timeline) → SerializedTimeline` – JSON-safe wire format with version stamp.
  - `deserializeTimeline(input: unknown) → SerializedTimeline` – validates structure + schema version; throws on mismatch.
  - `replayTimeline(timeline, system, opts?) → Promise<void>` – walks frames in order, re-dispatches recoverable events.
  - `SerializedTimeline` + `ReplayOptions` + `ReplayableSystem` types.

  **v0.1 scope (deliberately narrow):** today reconstructs `MUTATE` dispatches from `@directive-run/mutator`-shaped `pendingMutation` fact.change frames. Other dispatch sources land when core emits first-class `event.dispatch` observation events. The dispatchable-frame filter (`{ dispatchable: true }`, default) skips lifecycle-internal events (`system.start`, `reconcile.*`, `derivation.compute`, ...).

  **v0.2 scope (deferred):** auto-derived vitest source codegen (`directive replay <id>.json` → `<id>.test.ts`); determinism gate; mock-stub generation from recorded resolver pairs.

  5 new tests covering JSON round-trip, deserialize validation, dispatchable replay, non-dispatchable skip, and `dispatchable: false` walk mode.

## 0.1.0 – 2026-04-29

Initial release.

### Added

- `recordTimeline(system, { id })` – subscribe to a Directive system's
  `observe()` stream and capture every lifecycle event as a timestamped
  frame in a named timeline.
- `getTimeline(id)` / `clearTimeline(id)` / `clearAllTimelines()` /
  `setRegistryCap(n)` – registry access + bounded retention.
- `withTimeline(id, system, fn)` – convenience wrapper that
  auto-stops on block resolve / throw.
- `formatTimeline(timeline, opts?)` – render a multi-line, optionally
  ANSI-colored trace. Includes `maxFrames`, `include`, `valuePreviewLen`
  options.
- `TimelineReporter` (from `@directive-run/timeline/reporter`) – Vitest
  reporter that, on test failure, looks up the timeline by the test's
  full name and prints it inline with the failure.
- **Causal-graph matchers** (`./matchers` subpath): five vitest
  matchers – `toReachInMs`, `toFireConstraint`, `toMutate`,
  `toResolveWithinMs`, `toCascade` – that assert against the recorded
  `ObservationEvent` stream. `import '@directive-run/timeline/matchers'`
  registers them globally; `registerMatchers(expect)` is the explicit
  alternative. Each operates on the same frame stream `formatTimeline`
  renders and `replayTimeline` re-dispatches.
- **Serialize and replay:** `serializeTimeline()` + `deserializeTimeline()` +
  `replayTimeline()` – JSON-roundtrip a recorded timeline and replay
  its dispatched events against a fresh system. Today reconstructs
  `MUTATE` dispatches from `@directive-run/mutator`-shaped
  `pendingMutation` fact.change frames; the dispatchable-frame set
  expands as core emits first-class `event.dispatch` observation
  events. v0.2 will add codegen for vitest source files.

### Built on

- `@directive-run/core`'s shipped `system.observe(observer)` API +
  fully-typed `ObservationEvent` stream. No core changes required.

### Known gaps

- Reporter looks up timeline by test name only – no auto-association
  with the system creator. If you create multiple systems in one test,
  record each with a distinct ID and decide which to print.
- Fact-change frames hold references, not snapshots. If a test mutates a
  fact's nested object after the change, the timeline shows the mutated
  state. Use JSON snapshot in handlers if you need at-event values.
- Reporter's `fullTestName` reads only the leaf task name (vitest 1.x
  doesn't expose ancestor pointers). For deeply nested describes, the
  ID convention `expect.getState().currentTestName!` covers the
  hierarchical name reliably.

### Roadmap

- **v0.2** – interactive CLI scrubbing (`n`/`p` step through frames).
- **v0.3** – web UI swim-lane renderer (vitest UI plugin).
- **v0.4** – timeline diff mode (CI vs local divergence detection).
