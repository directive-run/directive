# @directive-run/query

## 2.0.0

### Major Changes

- [#495](https://github.com/directive-run/directive/pull/495) [`6252b72`](https://github.com/directive-run/directive/commit/6252b7203b198649a34e41e6925c911035427083) Thanks [@jasoncomes](https://github.com/jasoncomes)! - For Directive 2.0. Both packages now need `@directive-run/core` 2.0 (peer
  range `^2.0.0`). If you are staying on core 1.x, stay on query 1.x and
  sources 1.x.

  Core 2.0 asks for each entry in a module's `sources:` map to be wrapped in
  `source()` from `@directive-run/core/source`. These two packages now do that
  for the sources they create, so you do not need to import `source()` for them:

  - query: `createQuery`, `createListQuery`, `createInfiniteQuery`,
    `createSubscription`, and everything built on them (`withQueries`,
    `createGraphQLQuery`, `createQueryModule`, `createQuerySystem`).
  - sources: `sourceFromDOAlarm`, `sourceFromWebSocketMessage` and
    `sourceFromSupabaseChannel`. They now return a `SourceFeature`, which is
    still a `SourceDef`, and `sourceFromDOAlarm` keeps `tick()`.

  Apart from upgrading core, you change nothing. Wrapping an entry a second time
  is harmless. Two cases are still yours to handle:

  - Sources you write yourself, including the `sources:` in the module config
    you pass to `withQueries`, need `source()`, as core 2.0's migration guide
    says.
  - A copy of a returned source made with spread syntax (`{ ...def }`) drops the
    wrap. Pass the copy to `source()` again.

## 1.3.1

### Patch Changes

- [#178](https://github.com/directive-run/directive/pull/178) [`ae6fdc0`](https://github.com/directive-run/directive/commit/ae6fdc086015286f251e002ec45cfc91957b9cda) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Package metadata: each export now declares types per condition (`.d.cts` for `require`), so CommonJS consumers get CommonJS type declarations instead of the ESM ones. The repository URL now uses the `git+https://…git` form. No runtime change.

## 1.3.0

### Minor Changes

- [#172](https://github.com/directive-run/directive/pull/172) [`d78d873`](https://github.com/directive-run/directive/commit/d78d8731ff4927f4589867711c1c08381ccaff88) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Focus, reconnect, polling, cache expiry and subscription streams are sources.

  Every one of these used to be an effect that wrote facts from a callback the
  outside world fired. Effects can no longer write facts, so each is now a
  source that publishes an event, and a handler turns the event into facts. A
  query definition gains `sources`, `events` and `schema.events`, and
  `withQueries` merges them into the module. `effects` is still present and
  empty. Sources attach at `start()`, detach at `stop()`, and never re-attach on
  a history rewind, so no undo re-subscribes a stream or re-arms a timer.

  What you can see change:

  - **Cache expiry is exact.** One timer is set for `dataUpdatedAt +
expireAfter`. It used to be a check that polled every
    `min(expireAfter, 5s)`, so data could outlive its `expireAfter` by up to
    five seconds.
  - **A static `refetchInterval` polls only while the query has a key.** It
    used to poll even when `key()` returned null (the refetch then did
    nothing).
  - **A function `refetchInterval`** is asked on every reconcile; a new value
    re-arms the timer and a falsy one stops it. It used to restart its timer on
    every change to the query's state.
  - **Subscriptions** are keyed sources. Re-keying closes the old stream before
    the new one opens, and data from a stream that has been replaced is
    ignored. `subscribe` still receives the key object `key()` returned. When
    `key()` goes to null the stream closes and the state resets to idle, now
    through a small constraint and resolver. When `enabled()` returns false the
    stream now closes and the state resets to idle; it used to stay open. At `stop()`, streams close in
    reverse order of registration, like every source.
  - `onStop` is removed from `SubscriptionDefinition` and `QueryDefinition`,
    and `withQueries` no longer runs it. Long-lived resources belong in a
    source, whose teardown runs at `stop()`.
  - New internal event names appear in `inspect()`, plugin hooks and the
    observation stream: `_q_<name>_FOCUSED`, `_ONLINE`, `_POLL_TICK`,
    `_EXPIRED`, and `_SUB_STARTED` / `_SUB_DATA` / `_SUB_ERROR` /
    `_SUB_COMPLETE`. Each is a dispatched event, so with history enabled each
    takes a snapshot unless `history.snapshotEvents` excludes it.

## 1.2.2

### Patch Changes

- [#109](https://github.com/directive-run/directive/pull/109) [`e0d300e`](https://github.com/directive-run/directive/commit/e0d300e0a92c80cb7430bbe7bd56b6f5678ce61e) Thanks [@jasoncomes](https://github.com/jasoncomes)! - **A subscription with a constant key no longer dies the first time anything else in the system changes.**

  `createSubscription` closed its stream from an effect cleanup. Directive fires an effect's cleanup before every re-run as well as at teardown, and the two are indistinguishable from inside it — so the cleanup was aborting a stream that was about to carry on.

  That alone would have been survivable if subscriptions re-ran rarely. They do not. An auto-tracked effect whose `key()` reads no facts records no dependencies, and no dependencies is read as "unknown", which means it re-runs on every reconcile. A subscription keyed on a constant is exactly that shape, and it is the ordinary shape — `key: () => "notifications"` is what most subscriptions look like.

  The failure was silent and total. The controller aborted, the body's same-key early return declined to establish a replacement because as far as it could tell one was already live, and every callback afterwards was a no-op. No error surfaced. The resource state simply froze on whatever had arrived before the first unrelated fact changed anywhere in the system, and kept reporting itself as connected.

  The cleanup now marks rather than tears down, and the two things that genuinely end a stream do it themselves: a re-key, handled by the body that is already building the replacement, and system stop, which arrives on the module's `onStop` after every effect cleanup has fired. A re-run marks and then clears the mark, and the stream never notices.

  **Stopping the system is now what closes the stream, so a system you discard must be stopped.** Previously the effect cleanup closed it, and cleanup runs on teardown too, so a system dropped without `stop()` still had its stream torn down on the way out. The only teardown path now is `onStop`. If you build a system per request, per test, or per tenant, stop it when you are done — otherwise its stream stays open for the life of the process:

  ```typescript
  const system = createSystem({ module: withQueries([liveOrders], config) });
  system.start();
  try {
    await handle(system);
  } finally {
    system.stop(); // closes the subscription's stream
  }
  ```

  The registry holding established streams is keyed per system, so stopping one closes that system's stream and leaves every other system built from the same definition alone. The identity used is the facts store, because it is the one thing both sides of a teardown can name: an effect sees a module-scoped facts view, `onStop` sees the store-wide one, and in a namespaced system those are two different objects over a single store that Directive creates exactly once per system.

  A teardown that throws no longer strands the streams behind it. These close independent streams, and one failing used to end the loop that runs them — leaving every stream registered after it open, still reporting its last value rather than going quiet. Each now runs regardless, and a throw is reported rather than propagated.

  `SubscriptionDefinition.onStop` is optional, so a hand-built definition — a test double, a wrapper typed as that interface — does not have to supply one. `createSubscription` always does.

## 1.2.1

### Patch Changes

- [`3a86db7`](https://github.com/directive-run/directive/commit/3a86db7a9ff55cff81150eadc766ae3ca47e5790) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Bump `vitest` to `^3.2.6` across every package that pins it directly, closing GHSA-9crc-q9x8-hgqq (arbitrary file read via Vitest's UI server prior to 3.2.6). Dev-dependency only — no runtime code ships to consumers changes. The full workspace test suite (5,383 tests across 195 files) runs green on 3.2.7.

  Per-package `test` scripts now delegate to the workspace root (`cd ../.. && vitest run packages/<name>/`) to match Vitest 3's cwd-relative `include` resolution.

## 1.2.0

### Minor Changes

- [`b529dfe`](https://github.com/directive-run/directive/commit/b529dfebb47c0bc0b1dd12765af575202c041254) Thanks [@jasoncomes](https://github.com/jasoncomes)! - `createSubscription` gains an `onComplete` callback for stream-terminal signalling.

  Push-based subscriptions previously had no way to say "the stream is done"
  distinct from "another value just arrived." Every `onData` call set
  `status: "success"` / `isFetching: false`, so streaming consumers couldn't
  tell a partial chunk from the final one. AI streaming code that finalised
  on the first success status would tear the underlying transport down after
  one or two tokens.

  ```ts
  const chat = createSubscription({
    name: "reply",
    key: (f) => (f.prompt ? { prompt: f.prompt } : null),
    subscribe: (params, { onData, onError, onComplete, signal }) => {
      const es = new EventSource(`/api/chat?prompt=${params.prompt}`);
      es.onmessage = (e) => {
        const frame = JSON.parse(e.data);
        if (frame.type === "done") {
          onComplete();
          es.close();
        } else {
          onData((prev) => (prev ?? "") + frame.text);
        }
      };
      es.onerror = () => onError(new Error("stream error"));
      signal.addEventListener("abort", () => es.close());
    },
  });
  ```

  `ResourceState<T>` now carries an `isComplete: boolean` flag:

  - `isSuccess && !isComplete` – data updated, more chunks may arrive
  - `isComplete` – stream ended cleanly, no further values will be pushed

  The flag is reset to `false` whenever the subscription is re-keyed.

  Also fixes a long-standing bug where the subscription effect re-ran on its
  own writes, firing the cleanup and aborting the live `AbortController` on
  the first emission. Prev-key bookkeeping now lives in a closure
  `WeakMap<facts, string>` instead of in the fact store, and prev state
  reads are untracked. The auto-tracked deps now match what `keyFn(facts)`
  reads, which is the right identity for a subscription.

  For one-shot queries and mutations, `isComplete` is always `false`.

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

- [`9472c51`](https://github.com/directive-run/directive/commit/9472c51fc4dd5b513373bc019a5eff5bc134039f) Thanks [@jasoncomes](https://github.com/jasoncomes)! - `serializeKey` filters `__proto__`, `constructor`, and `prototype` out of
  input keys. The internal accumulator was already null-prototype but the
  input itself wasn't sanitised, which left a prototype-pollution surface
  the next time the serialized JSON was parsed and merged upstream. With
  the filter, a cache key shape that includes one of those names produces
  the same serialised string as one that does not.

## 1.1.0

### Minor Changes

- [`f2b306b`](https://github.com/directive-run/directive/commit/f2b306b86ea9df3820fedd7513d9b1e9f065524d) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Add `createListQuery` – per-key cached fetches for the "N items each fetched independently" pattern

  `createQuery` is intentionally singular: one ResourceState per query name; key change replaces the entry. That fits page-level "current entity" patterns but breaks "render N cards each fetching its own data" – the canonical TanStack Query case where you'd call `useQuery({queryKey: ["X", id]})` N times and each component gets independent state.

  `createListQuery` keeps the rest of Directive Query's contract – facts as cache, ResourceState derivation, structural sharing, retry, polling – but the cache is `Record<serializedKey, ResourceState<T>>` instead of a single slot. The constraint emits ONE requirement per active key, so the resolver runs in parallel, one invocation per item. Existing requirement coalescing in core dedupes simultaneous fetches for the same key.

  ```ts
  import { createQuerySystem } from "@directive-run/query";

  const sys = createQuerySystem({
    facts: { activeGameIds: [] as string[] },
    listQueries: {
      drift: {
        keys: (f) =>
          f.activeGameIds.length > 0
            ? f.activeGameIds.map((id) => ({ gameId: id }))
            : null,
        fetcher: async ({ gameId }, signal) => {
          const res = await fetch(`/api/drift?id=${gameId}`, { signal });
          return res.json();
        },
        refetchAfter: 30_000,
      },
    },
  });

  // Page sets the active list:
  sys.facts.activeGameIds = ["abc", "xyz", ...32_more_ids];

  // Each card component reads its own entry by params:
  const drift = sys.listQueries.drift.peek({ gameId: "abc" });
  if (drift?.isSuccess) render(drift.data);
  ```

  **API surface:**

  - `createListQuery({name, keys, fetcher, refetchAfter, refetchInterval, retry, ...})` – most `createQuery` options carry over.
  - `keys: (facts) => TKey[] | null` – return the active list of keys (null/empty disables).
  - Bound handle (`system.listQueries.X`) exposes:
    - `peek(params)` – pure cache lookup, returns `ResourceState<T> | null`.
    - `refetch(params)` – single-key refetch.
    - `refetchAll()` – re-fire every active key.
    - `setData(params, data)` – optimistic write for one key.
    - `invalidate(params)` / `invalidateAll()` – mark stale.
  - New `bindListQueryHandle(facts, name)` for callers using `createModule` + `withQueries` directly (without `createQuerySystem`).

  **Why the storage is `Record<string, ResourceState>` (not `Map`):** facts must be JSON-serializable for time-travel snapshots and structuredClone safety. Plain objects keyed by `serializeKey()` round-trip cleanly. The derivation exposes the record directly – consumers iterate via `Object.entries()` or look up by stringified key (the bound handle's `peek()` does the lookup for you).

  **Why state is replaced (not mutated) on each write:** matches `createQuery`'s reactivity convention. The engine's fact-change tracker fires on reference replacement; in-place mutation of a record's keys would silently bypass it.

## 1.0.0

### Patch Changes

- Updated dependencies [[`a6a23b2`](https://github.com/directive-run/directive/commit/a6a23b2e52377a07bbbde52a89dcffcc3db2f826)]:
  - @directive-run/core@1.0.0

## 0.1.3

### Patch Changes

- [`627b7a7`](https://github.com/directive-run/directive/commit/627b7a7349fe2be0f3aca5bc54127aafba4863e0) Thanks [@jasoncomes](https://github.com/jasoncomes)! - SSR hydration for all adapters, query cache persistence, audit fixes

  - core: Add `mergeHydrationFacts` shared utility, cache `wrapWithNestedWarning` proxies, wire resolver key to engine, ship observability from .lab, add `getInflightCount()`, consolidate `safeStringify`
  - react: `useHydratedSystem` uses shared `mergeHydrationFacts`
  - vue: Add `DirectiveHydrator` component + `useHydratedSystem` composable
  - svelte: Add `setHydrationSnapshot` + `useHydratedSystem`
  - solid: Add `DirectiveHydrator` + `useHydratedSystem`
  - lit: Add `HydrationController` with lifecycle management
  - ai: Split the orchestrator into smaller modules, rename `dispose()` to `destroy()`, enable bundle splitting (246KB -> 109KB), remove legacy shims
  - query: Add `persistQueryCache` plugin for offline cache persistence

## 0.1.2

### Patch Changes

- [`97a780c`](https://github.com/directive-run/directive/commit/97a780c1d6bdf7b647e0118443dbedd6bbf6e6b7) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Post-release bug fixes:

  - Fix useSelector dep-retracking when selector function changes (React adapter)
  - Fix GraphQL headers function type (removed misleading facts parameter)
  - Fix expireAfter GC re-run bug (polling now restarts after re-activation cycles)
  - Cap mutateAsync pendingPromises Map at 100 with FIFO eviction
  - Harden replaceEqualDeep with Object.create(null) for prototype pollution defense
  - Document type inference tradeoff in createQuerySystem JSDoc
  - Add @directive-run/react install note to README

## 0.1.1

### Patch Changes

- [`0e51375`](https://github.com/directive-run/directive/commit/0e51375f17cb6b271b5af58b0c49f72b6ea945a5) Thanks [@jasoncomes](https://github.com/jasoncomes)! - Add @directive-run/query – declarative data fetching with causal cache invalidation.

  New package: createQuery, createMutation, createSubscription, createInfiniteQuery, createBaseQuery, createGraphQLQuery, createGraphQLClient, createQuerySystem, createQueryModule, withQueries, explainQuery. 191 tests across 15 test files.

  Framework adapters: useQuerySystem hook added to React, Vue, Svelte, Solid. QuerySystemController added to Lit. Factory pattern keeps @directive-run/query as zero-coupling optional dep.
