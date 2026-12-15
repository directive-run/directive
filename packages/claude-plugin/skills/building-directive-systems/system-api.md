# System API

> Covers `@directive-run/core` — `createSystem`, the system instance surface, hydration, inspection, distributable snapshots.

The system is created with `createSystem()` and is the runtime that orchestrates modules, constraints, resolvers, and plugins.

## Decision Tree: "How do I interact with the system?"

```
What do you want to do?
├── Read/write state → system.facts.fieldName
├── Read computed values → system.derive.derivationName
├── Dispatch user actions → system.events.eventName(payload)
├── React to changes → system.subscribe() or system.watch()
├── Wait for a condition → system.when()
├── Wait for all async to finish → system.settle()
├── Debug/inspect current state → system.inspect() (needs inspect())
├── Control lifecycle → system.start() / system.stop() / system.destroy()
└── Multi-module access → system.facts.moduleName.fieldName
```

## Creating a System

```typescript
import { createSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { inspect } from "@directive-run/core/inspect";
import { loggingPlugin, devtoolsPlugin } from "@directive-run/core/plugins";

// Single module – direct access to facts/derive/events
const system = createSystem({
  module: myModule,
  plugins: [loggingPlugin(), devtoolsPlugin()],
  history: history({ maxSnapshots: 100 }),
  inspect: inspect(), // devtoolsPlugin's inspection panel needs it
});

// Multi-module – namespaced access
const system = createSystem({
  modules: {
    auth: authModule,
    cart: cartModule,
    ui: uiModule,
  },
  plugins: [devtoolsPlugin()],
  inspect: inspect(),
});
```

## Optional Parts Are Imports (Directive 2.0)

In 2.0 the optional parts of a system are imports. Pass each part you use to
`createSystem` under its own key. A part you do not pass is not in your bundle.
Using a member of a part you did not pass throws an error with code
`E_FEATURE_MISSING` that names the import; calling it is also a type error.

| You use | Pass to `createSystem` | Import |
|---|---|---|
| `system.history`, `system.onHistoryChange` | `history: history()` | `@directive-run/core/history` |
| `system.trace` | `trace: trace()` (brings `inspect()` with it) | `@directive-run/core/trace` |
| `system.inspect()` | `inspect: inspect()` | `@directive-run/core/inspect` |
| `system.observe()` | `observe: observe()` | `@directive-run/core/observe` |
| `system.meta`, tags that drive redaction | `meta: meta()` | `@directive-run/core/meta` |
| `register`, `assign`, `unregister`, `call`, `isDynamic`, `listDynamic` | `dynamic: dynamic()` | `@directive-run/core/dynamic` |
| `getDistributableSnapshot()`, `watchDistributableSnapshot()` | `distributable: distributable()` | `@directive-run/core/distributable` |
| Definitions written as data (`when: { ... }`) | `predicates: predicates()` | `@directive-run/core/predicates` |

Two parts wrap one definition instead: `source(def)` from
`@directive-run/core/source` around each module `sources:` entry, and
`batch({ ... })` from `@directive-run/core/batch` for a resolver's enabled
batching. `restore()`, `getSnapshot()`, `registerModule()` and plugins stay
built in. To check for a part without throwing, use
`hasFeature(system, history)` from `@directive-run/core`.

Upgrading 1.x code: `npx @directive-run/cli migrate 2 src` rewrites most of it
and leaves a `// TODO(directive-2)` line where it cannot decide. The full list
of changes is the migration guide, `packages/core-next/MIGRATION.md` in the directive repository.

## Facts: Reading and Writing State

```typescript
// Single module
system.facts.count = 5;
const val = system.facts.count;

// Multi-module – access through module namespace
system.facts.auth.token = "abc123";
system.facts.cart.items = [];
const token = system.facts.auth.token;
```

Facts are proxy-based. Mutations are tracked automatically and trigger derivation recomputation, constraint evaluation, and effect execution.

## Derivations: Reading Computed Values

```typescript
// Single module
const loading = system.derive.isLoading;
const display = system.derive.displayName;

// Multi-module
const isAdmin = system.derive.auth.isAdmin;
const total = system.derive.cart.totalPrice;
```

Derivations are read-only. They recompute lazily when their tracked facts change.

## Events: Dispatching Actions

```typescript
// Single module
system.events.increment();
system.events.setUser({ user: { id: "1", name: "Alice" } });

// Multi-module
system.events.auth.login({ email: "alice@example.com" });
system.events.cart.addItem({ productId: "p1", quantity: 2 });
```

Events are synchronous. They mutate facts in the event handler, which triggers the reactive pipeline.

## Subscribing to Changes

```typescript
// Subscribe to specific keys (facts or derivations)
const unsub = system.subscribe(["count", "isLoading"], () => {
  console.log(system.facts.count, system.derive.isLoading);
});

// Watch a single value with old/new
system.watch("count", (newVal, oldVal) => {
  console.log(`Count: ${oldVal} -> ${newVal}`);
});

// Unsubscribe
unsub();
```

## Waiting for Conditions

```typescript
// Wait until a condition is true
await system.when((facts) => facts.phase === "done");

// With timeout – throws if condition not met in time
await system.when((facts) => facts.phase === "done", { timeout: 5000 });
```

## Settling: Waiting for Async Completion

```typescript
system.start();

// Wait for all resolvers and async constraints to complete
await system.settle();

// With timeout
await system.settle(5000); // Throws if not settled in 5s

// Check settlement state synchronously
if (system.isSettled) {
  console.log("All resolvers complete");
}

// Subscribe to settlement changes
const unsub = system.onSettledChange(() => {
  console.log("Settlement:", system.isSettled);
});
```

## Reading by Key

```typescript
// Read fact or derivation by string key
const count = system.read("count");
const isLoading = system.read("isLoading");

// Multi-module – use dot notation
const token = system.read("auth.token");
const total = system.read("cart.totalPrice");
```

## Inspecting System State

Needs `inspect: inspect()` from `@directive-run/core/inspect` on `createSystem`.

```typescript
const inspection = system.inspect();

// Unmet requirements
inspection.unmet;
// [{ id: "req-1", requirement: { type: "FETCH_USER" }, fromConstraint: "needsUser" }]

// Inflight resolvers
inspection.inflight;
// [{ id: "req-2", resolverId: "fetchData", startedAt: 1709000000 }]

// Facts with meta
inspection.facts;
// [{ key: "userId", meta: { label: "User ID" } }, { key: "count" }]

// Constraints with state + meta
inspection.constraints;
// [{ id: "needsUser", active: true, disabled: false, priority: 0, hitCount: 3, meta: { label: "..." } }]

// Resolver definitions + meta
inspection.resolverDefs;
// [{ id: "fetchUser", requirement: "FETCH_USER", meta: { label: "..." } }]

// Resolver statuses (inflight only)
inspection.resolvers;
// { "req-1": { state: "running" } }

// Effects, derivations, modules — all with optional meta
inspection.effects;     // [{ id: "log", meta: { ... } }]
inspection.derivations; // [{ id: "doubled", meta: { ... } }]
inspection.modules;     // [{ id: "auth", meta: { ... } }]
inspection.events;      // [{ name: "increment", meta: { ... } }]

// Sources with per-source telemetry. Operators read these to answer
// "is this source publishing?" / "did it error?" / "is the engine
// silently dropping its publishes?" without registering a custom
// plugin. Counters reset at every system.start() cycle.
inspection.sources;
// [{
//   id: "messages::supabaseRealtime", // prefixed in a namespaced system
//   moduleId: "messages",
//   localId: "supabaseRealtime",      // the id the module declared
//   attached: true,
//   attachedAt: 1709000000,
//   detachedAt: null,
//   // publishCount counts publishes a handler ran for.
//   publishCount: 47,
//   lastPublishAt: 1709000123,
//   // dropCount counts publishes the engine rejected (post-stop,
//   // BLOCKED_PROPS event name, empty / non-string name, no handler for
//   // the event) or the manager coalesced / dropped after the gate closed.
//   dropCount: 0,
//   lastDropReason: null,        // | "post-destroy" | "post-stop"
//                                 // | "blocked-event-name"
//                                 // | "invalid-event-name"
//                                 // | "unknown-event"
//                                 // | "cross-module-event"
//                                 // | "coalesced" | "gate-closed"
//   lastDropAt: null,
//   errorCount: 0,
//   lastError: null,             // { phase, message (truncated), at } | null
//   meta: { label: "Supabase channel" },
// }]

// Aggregate — number of sources currently attached (== count of `attached: true` rows).
inspection.attachedSourceCount;  // 3

// Unmet requirements (no matching resolver)
inspection.unmet;

// Explain why a requirement exists (uses meta.label + meta.description)
const explanation = system.explain("req-123");
```

## Definition Meta

Attach optional metadata to any definition for debugging, devtools, and AI context:

```typescript
// On constraints, resolvers, effects — meta field
constraints: {
  needsAuth: {
    when: (f) => !f.user,
    require: { type: "LOGIN" },
    meta: { label: "Requires Auth", category: "auth", tags: ["critical"] },
  },
},

// On derivations — { compute, meta } object form
derive: {
  displayName: {
    compute: (f) => `${f.first} ${f.last}`,
    meta: { label: "Display Name" },
  },
},

// On facts — chainable .meta()
schema: { facts: { email: t.string().meta({ label: "Email", tags: ["pii"] }) } },

// On modules
meta: { label: "Auth Module", category: "auth" },

// system.meta needs `meta: meta()` from "@directive-run/core/meta"
// O(1) accessor
system.meta.constraint("needsAuth")?.label;  // "Requires Auth"
system.meta.fact("email")?.tags;             // ["pii"]
system.meta.module("auth")?.label;           // "Auth Module"

// Bulk queries
system.meta.byTag("pii");                       // MetaMatch[] — every match
system.meta.byTag("pii", { kind: "fact" });     // just the facts
system.meta.carriesTag("fact", "email", "pii"); // boolean | undefined, O(1)
system.meta.subscribe(["pii"], rebuild, { immediate: true }); // -> unsubscribe
```

With `meta()`, meta is frozen at registration (Object.create(null) + Object.freeze). Without it, tags are not checked, and tags drive redaction: pass `meta()` whenever you tag facts. `label`, `description`, `category` and `color` are informational; `tags` and `tagBoundary` are not — they decide what gets redacted, and `carriesTag` is designed to be asked per fact write. See [Definition Meta docs](https://directive.run/docs/advanced/meta).

## Observation Protocol

Typed event stream for all lifecycle events — enables browser extensions, third-party tools, and test assertions. Needs `observe: observe()` on `createSystem`:

```typescript
import { createSystem, type ObservationEvent } from "@directive-run/core";
import { observe } from "@directive-run/core/observe";

const system = createSystem({ module: myModule, observe: observe() });

const unsub = system.observe((event: ObservationEvent) => {
  if (event.type === "constraint.evaluate") console.log(event.id, event.active);
  if (event.type === "resolver.complete") console.log(event.resolver, event.duration);
  if (event.type === "fact.change") console.log(event.key, event.prev, "→", event.next);
});

// Every fact.change carries an `origin`: "authored" (your program made the
// write), "restore" (a history navigation replayed it) or "hydrate"
// (initialFacts / hydrate / system.restore loaded stored state). It is stamped
// at the write, so a batch holding writes of more than one origin reports each
// correctly. It is NOT an authenticity signal — "authored" only means the write
// did not arrive through a replay or hydration door.
system.observe((event) => {
  if (event.type === "fact.change" && event.origin === "authored") {
    console.log("the program wrote", event.key);
  }
});

// 23 event types: fact.change, constraint.evaluate/error,
// requirement.created/met/canceled, resolver.start/complete/error/write.rejected,
// effect.run/error, derivation.compute,
// source.attach/publish/detach/error,
// reconcile.start/end, system.init/start/stop/destroy

unsub(); // Stop observing
```

Zero overhead when no observers. Implemented as an internal plugin.

## Lifecycle

```typescript
// Start – begins constraint evaluation and reconciliation
system.start();

// Stop – pauses evaluation, cancels inflight resolvers
system.stop();

// Destroy – cleans up all resources, subscriptions, plugins
system.destroy();

// Lifecycle order:
// createSystem() → system.start() → ... → system.stop() → system.destroy()
```

`system.start()` is auto-called in most cases. Call it explicitly when you need to set up subscriptions before the first evaluation cycle.

## Constraint Control at Runtime

```typescript
// Disable a constraint – it won't be evaluated
system.constraints.disable("fetchWhenReady");

// Check if disabled
system.constraints.isDisabled("fetchWhenReady"); // true

// Re-enable – triggers re-evaluation on next cycle
system.constraints.enable("fetchWhenReady");
```

## SSR and Hydration

Four mechanisms for populating a system with external state:

```typescript
// 1. initialFacts – simplest, at construction time
const system = createSystem({
  module: myModule,
  initialFacts: { userId: "user-1", name: "Alice" },
});
system.start();

// 2. system.hydrate() – async, before start()
const system = createSystem({ module: myModule });
await system.hydrate(async () => {
  const res = await fetch('/api/state');

  return res.json();
});
system.start();

// 3. system.restore() – sync, applies facts from a snapshot
const system = createSystem({ module: myModule });
system.restore(serverSnapshot);
system.start();

// 4. DirectiveHydrator + useHydratedSystem (React only)
// Server: getDistributableSnapshot() → serialize (needs `distributable: distributable()`)
// Client: <DirectiveHydrator snapshot={s}><App /></DirectiveHydrator>
//         useHydratedSystem(module) inside App
```

### SSR Lifecycle

```typescript
// Server: create → start → settle → snapshot → destroy
const system = createSystem({
  module: pageModule,
  initialFacts: { userId: req.user.id },
});
system.start();
await system.settle(5000); // Throws on timeout
const snapshot = system.getSnapshot();
system.stop();
system.destroy();
```

### Snapshot Types

- `SystemSnapshot` – facts only, used with `getSnapshot()` / `restore()`
- `DistributableSnapshot` – facts + derivations + metadata + TTL, used with `getDistributableSnapshot()` and `DirectiveHydrator`. `getDistributableSnapshot()` and `watchDistributableSnapshot()` need `distributable: distributable()` from `@directive-run/core/distributable`

### Avoiding Singletons

Never use module-level systems in SSR – they share state across concurrent requests. Always create a fresh system per request and destroy it when done.

## Runtime Dynamics

All four subsystems (constraints, resolvers, derivations, effects) share a uniform dynamic definition interface:

### Enable / Disable (Constraints & Effects only)

```typescript
system.constraints.disable("id");
system.constraints.enable("id");
system.constraints.isDisabled("id");

system.effects.disable("id");
system.effects.enable("id");
system.effects.isEnabled("id");
```

### Register / Assign / Unregister (All 4 subsystems)

These members need `dynamic: dynamic()` from `@directive-run/core/dynamic` on `createSystem`. A definition written as data (such as `when: { count: { $gt: 5 } }`) also needs `predicates: predicates()` from `@directive-run/core/predicates`.

```typescript
// Register a new definition at runtime
system.constraints.register("id", { when: ..., require: ... });
system.resolvers.register("id", { requirement: "TYPE", resolve: ... });
system.derive.register("id", (facts) => facts.count * 3);
system.effects.register("id", { run: (facts) => { ... } });

// Override an existing definition
system.constraints.assign("id", { when: ..., require: ... });

// Remove a dynamically registered definition (static = no-op + dev warning)
system.constraints.unregister("id");
```

Semantics: `register` throws if ID exists. `assign` throws if ID doesn't exist. `unregister` on static ID = dev warning, no-op. All three are deferred if called during reconciliation.

### Introspection

```typescript
system.constraints.isDynamic("id");  // true if registered at runtime
system.constraints.listDynamic();    // all dynamic constraint IDs
```

### getOriginal / restoreOriginal

When `assign()` overrides a static definition, the original is saved:

```typescript
system.getOriginal("constraint", "id");    // returns original definition
system.restoreOriginal("constraint", "id"); // restores it, returns true/false
```

### Dynamic Module Registration

```typescript
system.registerModule("chat", chatModule); // adds module to running system
```

See docs: https://directive.run/docs/advanced/runtime

## Production Builds

`@directive-run/core` publishes a second build under the `production` export condition, with every development check compiled out (dev warnings, dev-only validation and their message text). Bundlers that set the condition in a production build pick it with no configuration: webpack 5 (`mode: "production"`, so Next.js webpack builds too), Vite, and Rollup with `@rollup/plugin-node-resolve` (production unless `NODE_ENV` says otherwise). With esbuild, pass `--conditions=production`. Anything else gets the default build, whose dev check still folds away when `process.env.NODE_ENV` is defined as `"production"`, and which runs in production mode in a browser with no `process`.

A third build sits under the `development` export condition, with every development check compiled on. Vite's dev server and webpack 5 in `mode: "development"` pick it, so a browser dev server gets the dev warnings and checks (such as an effect writing a fact throwing) even though the browser has no `process`. It ships unminified, so it reads directly in devtools. No build ships sourcemaps; the default build is unminified too, so Node stack traces read without one. With esbuild, pass `--conditions=development` for a dev bundle.

The builds behave the same apart from the development checks. An SSR setup that externalizes packages can end up loading both (one through the server's own resolution, one through the client bundle); that is harmless and costs only the memory of a second copy.

## Common Mistakes

### Reading facts before settling

```typescript
// WRONG – resolver hasn't completed, facts are stale
system.start();
console.log(system.facts.user); // null

// CORRECT – wait for async resolution
system.start();
await system.settle();
console.log(system.facts.user); // { id: "1", name: "Alice" }
```

### Casting facts/derivations unnecessarily

```typescript
// WRONG – the schema already provides types
const profile = system.facts.profile as ResourceState<Profile>;

// CORRECT – types are inferred from the schema
const profile = system.facts.profile;
```

### Using single-line returns without braces

```typescript
// WRONG
system.watch("phase", (val) => { if (val === "done") return; });

// CORRECT
system.watch("phase", (val) => {
  if (val === "done") {
    return;
  }
});
```

### Forgetting to destroy

```typescript
// WRONG – resources leak
function setupSystem() {
  const system = createSystem({ module: myModule });
  system.start();

  return system;
}

// CORRECT – clean up when done
const system = createSystem({ module: myModule });
system.start();
// ... when finished:
system.stop();
system.destroy();
```

## See also

- [`core-patterns.md`](./core-patterns.md) — the modules that go into `createSystem({ module: ... })`
- [`multi-module.md`](./multi-module.md) — `createSystem({ modules: { ... } })` for namespaced systems
- [`history.md`](./history.md) — the `history:` config and the `system.history.*` time-travel surface
- [`plugins.md`](./plugins.md) — the `plugins:` config and the lifecycle hooks plugins observe
- [`react-adapter.md`](./react-adapter.md) — consuming a system from React components
