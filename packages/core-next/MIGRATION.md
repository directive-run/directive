# Upgrading from Directive 1.35 to 2.0

> This guide describes Directive 2.0.0, the package `@directive-run/core` at version 2.0.0. In this repository its source lives in `packages/core-next`; `packages/core` holds the private 1.x copy.

## What 2.0 changes

In 1.35 every app carries every part of the engine, used or not. In 2.0, ten optional parts become imports. You pass each part you use to `createSystem` under its own key, for example `history: history()`, or you wrap a single definition with it, for example `source(def)`. A part you do not import is not in your bundle, so the smallest real app is 35.2% smaller (see "Sizes"). There is no root re-export of the features, on purpose: skipping an import keeps the code out, even with a bundler that shakes poorly [Q2]. Restore, snapshots, effects, plugins and module registration stay built in. No other API changes in 2.0 (see "Not changing in 2.0").

## Words used in this guide

| Term | Meaning |
|---|---|
| feature | One optional engine part you import, such as `history`. |
| feature value | What a feature returns when you call it, such as `history()`. You pass it to `createSystem`. |
| wrapper | A feature that goes around one definition instead: `source(def)` for a module source, `batch({...})` for a resolver. |
| `featureMissing` | The error thrown when code uses a feature that was not passed. Its code is `E_FEATURE_MISSING`. |
| data form | A definition written as data instead of a function, such as `when: { hits: { $gte: 2 } }`. Data forms need `predicates()`. |
| the codemod | `directive migrate 2`, the command that rewrites 1.35 code for 2.0. |

## Upgrade in five steps

1. Run the codemod on your source: `directive migrate 2 src`. See "The codemod".
2. Search for `TODO(directive-2)` and settle each line. See "Reading the TODO lines".
3. Run `tsc --noEmit`. It catches the old option and definition shapes, and a call to a member of a feature you did not import (see the table below).
4. Run your tests. A forgotten import throws `featureMissing`, and the development message names the import to add. Tests are the main safety net.
5. Add `directive migrate 2 --check` to CI, so 1.35 forms do not creep back in.

**Where a forgotten import is caught:** checked with TypeScript 5.9.3 and a runtime probe (see "How this guide was checked").

| You forgot | Caught by `tsc` | Caught at runtime |
|---|---|---|
| A feature whose member you call, such as `system.inspect()` | Yes, as TS2684, whose text names the import: `The 'this' context of type '…' is not assignable to method's 'this' of type '"pass inspect() from \"@directive-run/core/inspect\" to createSystem"'`. This holds for every call of `inspect`, `observe`, `onHistoryChange`, `getDistributableSnapshot`, `watchDistributableSnapshot`, each method of `system.history` and `system.meta`, the six `dynamic()` members, and a destructured `const { inspect } = system; inspect()`. Hover the member: its type, `Missing<"inspect">`, names the import too | Yes, on the read |
| A feature member you read but do not call, such as `system.history.currentIndex`, `system.trace.length` or `const fn = system.inspect` | **No.** The read compiles, so that a system without the feature still fits a `SingleModuleSystem<S>` annotation | Yes, on the read |
| `history:` or `trace:` given `true` or a boolean variable | Yes, but as a generic overload error (TS2769) | Yes, at `createSystem` (plain `Error`, no code) |
| A null check such as `system.history === null` | **No.** The comparison still compiles | Yes, on the read |
| Nothing: you probe with `if (hasFeature(system, history))` | No error to catch: `hasFeature` narrows `system`'s type, so in the true branch each member the slot adds (`history` and `onHistoryChange`, `trace`, `inspect`, `observe`, `meta`, both distributable members) has its configured type. The false branch keeps the error | Never throws. True only when the system was built with the slot |
| An enabled `batch: { enabled: true, ... }` literal | Yes, as TS2769 | Yes, at `createSystem`, naming the resolver |
| An unwrapped `sources:` entry | Yes, as TS2769 | Yes, at `createSystem`, naming the module and key |
| `predicates()` for a data form | **No** | Yes, at registration, naming the definition |
| A plugin's required feature (F18 to F20) | No | Logged, not thrown (see "Plugins") |

## Feature imports at a glance

Every feature lives at `@directive-run/core/<entry>`. `hasFeature` comes from the root: `import { hasFeature } from "@directive-run/core"`.

| You use | Pass this | Import | Row |
|---|---|---|---|
| `system.history`, `system.onHistoryChange` | `history: history()` | `import { history } from "@directive-run/core/history"` | F1, F2 |
| `system.trace` | `trace: trace()` (brings `inspect()` with it) | `import { trace } from "@directive-run/core/trace"` | F4 |
| `system.inspect()` | `inspect: inspect()` | `import { inspect } from "@directive-run/core/inspect"` | F5 |
| `system.observe()` | `observe: observe()` | `import { observe } from "@directive-run/core/observe"` | F6 |
| `system.meta` | `meta: meta()` | `import { meta } from "@directive-run/core/meta"` | F7 |
| `register`, `assign`, `unregister`, `call`, `isDynamic`, `listDynamic` on `constraints`, `resolvers`, `effects`, `derive` | `dynamic: dynamic()` | `import { dynamic } from "@directive-run/core/dynamic"` | F9 |
| `getDistributableSnapshot()`, `watchDistributableSnapshot()` | `distributable: distributable()` | `import { distributable } from "@directive-run/core/distributable"` | F10 |
| A module `sources:` entry | `source(def)` around each entry | `import { source } from "@directive-run/core/source"` (singular) | F11 |
| A resolver's enabled `batch:` | `batch({ ... })` | `import { batch } from "@directive-run/core/batch"` | F12 |
| A data form (`when`, `on`, `patch`, `compute` written as data) | `predicates: predicates()` | `import { predicates } from "@directive-run/core/predicates"` | F13 |

**Still built in, no import:** `restore()`, `getSnapshot()`, `registerModule()`, `unregisterModule()` and `evict()` [Q3, F9].

## The break list

Every row the owner approved on 2026-12-05, plus the F20 widening approved the same day. F8 (restore as an import) was dropped, so restore stays built in [Q3]. "Auto" means the codemod rewrites it. "TODO" means it leaves a `// TODO(directive-2):` line for you.

| Row | What changes | What the codemod does | What you do by hand |
|---|---|---|---|
| F1 | `history: true` or `history: { ... }` becomes `history: history({ ... })` | Auto for `true` and object literals. TODO for anything else, such as `history: isDev` | Write the condition yourself: `history: isDev ? history() : undefined` |
| F2 | Reading `system.history` or `system.onHistoryChange` without `history()` throws `featureMissing`. In 1.35 it was `null` or a no-op | TODO at each read it cannot prove is configured | Replace `=== null` checks with `hasFeature(system, history)`. It narrows the type, so `system.history` and `system.onHistoryChange` compile after it (see "history" below) |
| F3 | `zeroConfig: true` no longer turns history on in development | TODO on each `zeroConfig: true` with no `history:` key | Add `history: history()` where you relied on it |
| F4 | `trace: true` or `trace: { maxRuns }` becomes `trace: trace({ maxRuns })`. Without it, `system.trace` throws, and it is missing from `Object.keys(system)` and from a spread copy (1.35 listed it as `null`) | Auto for literals. TODO otherwise, and on reads that used to see `null` | As F1 and F2. `hasFeature(system, trace)` narrows the type, so `system.trace` compiles after it |
| F5 | `system.inspect()` needs `inspect()` | Adds it where it can trace the use. Otherwise adds it to every system, with a TODO | Delete an over-added import if that system never calls the member |
| F6 | `system.observe()` needs `observe()` | As F5 | As F5 |
| F7 | `system.meta` needs `meta()`. Without it, definitions' `meta` and fact schema types are not frozen at start, so the missing-type check is skipped. Tags (`t.x().meta({ tags })` or a definition's `meta: { tags }`) are checked only when the system configures `meta()`, and tags drive redaction | As F5 for `system.meta`. A module that declares tags gets `meta: meta()` on every `createSystem` it reaches, even if nothing reads `system.meta`. TODO at the module when it cannot trace one | As F5. Where a TODO sits on a module, add `meta: meta()` to every `createSystem` built from it |
| F9 | The six dynamic members need `dynamic()`. Without it they are hidden from a spread of `system.constraints` (and the other three), and reading any of them throws | As F5, matching the six names under the four members, also through a cast: `(system.derive as any).register(...)`, `(<any>system.resolvers).register(...)`, `as unknown as X`, `satisfies X` and `!` count the same as the plain call. `assertDynamic` and `assertNotDynamic` from `@directive-run/core/testing` count as uses: it adds `dynamic()` to the system they check, or leaves a TODO when it cannot trace that system | As F5 |
| F10 | `getDistributableSnapshot()` and `watchDistributableSnapshot()` need `distributable()` | As F5 | As F5 |
| F11 | Each module `sources:` entry must be wrapped in `source()`. An unwrapped entry throws at `createSystem` or `registerModule`. In 1.35 a missing part meant the key was silently ignored | Wraps object literals, and the literal a local factory returns, also when the `sources:` map is passed to a helper. A `const` that holds a def, used as `key: name`, is wrapped once where it is declared. Leaves values from known wrapping helpers alone. TODO for spreads, computed values and the shorthand `{ name }` | Wrap defs that come from an exported factory (limit D6), and each entry a TODO names |
| F12 | A resolver's enabled `batch: { enabled: true, ... }` becomes `batch({ ... })`. An unwrapped enabled config throws when the resolver is registered | Wraps literal `enabled: true` objects, also on `resolvers.register` and `assign`. Leaves `enabled: false` alone. TODO otherwise | Wrap configs held in variables |
| F13 | A data form needs `predicates()`, or it throws at registration. This fixes a crash and two silent failures in 1.35 | Finds the modules that use data forms, then the `createSystem` calls that receive them. Also checks `derive.register` and `derive.assign`, even on a cast container such as `(system.derive as any)` or `(<any>system.derive)`: a `compute` that is a literal and not a function (such as `42` or a string) needs `predicates()`, which it adds to that system. TODO when it cannot follow a module, or cannot read the definition passed to a call | Add `predicates()` where a TODO says so. There is no compile-time check |
| F14 | Adapter options such as `useDirective({ history: true })` take feature values, like F1 and F4 | Auto at adapter call sites. TODO for non-literals | As F1 |
| F15 | System types gain a second type parameter for the features. `createSystem` infers it exactly: an unconfigured member is typed `Missing<"inspect">` (or the feature's own name), which names the import. Calling it is a compile error (TS2684) whose text names the import, as RFC §2.3 expected; reading it without a call still compiles. A hand-written `SingleModuleSystem<S>` with no second parameter means "every member present" [Q4] | Nothing needed | Nothing |
| F16 | The `featureMissing` message names the import. The code `E_FEATURE_MISSING` is unchanged. Production keeps only the code and the feature name | Nothing | Assert the code in tests, not the wording |
| F17 | `devtoolsPlugin()` shows the inspection panel only with `inspect()`. Without it, development logs "inspect not configured" once and the section is empty. It shows definition meta only with `meta()` | Adds `inspect()` | Add `meta()` if you want meta in devtools |
| F18 | `clobberLoopPlugin()` requires `inspect()` and `meta()` | Adds both | Nothing, unless a TODO appears |
| F19 | `clobberAlertPlugin()` requires `meta()` | Adds it | Nothing, unless a TODO appears |
| F20 | `createAuditLedger()` requires `observe()`, `inspect()`, and `meta()` unless `capturePII: true`. Without meta it cannot tell which facts are personal data | Adds them, and skips `meta()` when `capturePII: true` | Nothing, unless a TODO appears |
| F21 | `settleWithFakeTimers` needs `inspect()`. `createCoverageTracker` needs `inspect()` and `observe()`. `createTestObserver` needs `observe()`. Each throws on entry. `createTestSystem` installs what it needs and is unchanged | Adds them where it can trace the system. TODO otherwise | Add them to systems your tests build themselves |

## One example per feature

### history and the null check

```ts
import { createSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";

// 1.35: createSystem({ module, history: { maxSnapshots: 50 } })
const system = createSystem({ module, history: history({ maxSnapshots: 50 }) });
system.history.goBack();
```

- Options keep their 1.35 names, `maxSnapshots` and `snapshotModules`. `history(null)` is `history()`. `history: false`, `null` and `undefined` leave it off.
- A bare `history: true` now throws at `createSystem`. Development says ``createSystem's `history:` takes history() from "@directive-run/core/history"``. Production says `E_FEATURE_INVALID history`.

Code that tested for `null` probes with `hasFeature` instead. It never throws, and it takes the factory, a feature value or the slot name as a string. It narrows the type: after the probe, each member the slot adds has its configured type, on a single-module or a namespaced system, so the reads below compile even when `createSystem` got `history: isDev ? history() : undefined`. Import the feature under another name when a local is called `history`:

```ts
import { history as historyFeature } from "@directive-run/core/history";
if (!hasFeature(system, historyFeature)) return () => {}; // 1.35: if (!system.history) return () => {};
const history = system.history; // HistoryAPI: the probe narrowed `system`
const unsubscribe = system.onHistoryChange(refresh);
```

With a system typed `SingleModuleSystem<S>` (every slot, as an annotation without the second parameter), the probe changes nothing at compile time and still guards at runtime:

```ts
import { hasFeature, type SingleModuleSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";

function undo(system: SingleModuleSystem<any>) {
  if (!hasFeature(system, history)) return; // 1.35: if (system.history === null) return;
  system.history.goBack();
}
```

### trace

```ts
import { createSystem } from "@directive-run/core";
import { trace } from "@directive-run/core/trace";

// 1.35: createSystem({ module, trace: { maxRuns: 50 } })
const system = createSystem({ module, trace: trace({ maxRuns: 50 }) });
system.inspect(); // trace() brings inspect() with it [Q6]
```

`maxRuns` defaults to 100.

### inspect, observe, meta and distributable

These four only add members to the system, so they share one example.

```ts
import { createSystem } from "@directive-run/core";
import { distributable } from "@directive-run/core/distributable";
import { inspect } from "@directive-run/core/inspect";
import { meta } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";

const system = createSystem({
  module,
  inspect: inspect(),
  observe: observe(),
  meta: meta(),
  distributable: distributable(),
});
system.inspect();
system.observe((event) => console.log(event.type));
system.meta.constraint("tooHigh");
system.getDistributableSnapshot();
```

### dynamic

```ts
import { createSystem } from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";

const system = createSystem({ module, dynamic: dynamic() });
system.constraints.register("tooHigh", {
  when: (facts) => facts.count > 10,
  require: { type: "RESET" },
});
```

- Without `dynamic()`, reading any of the six members throws `featureMissing("dynamic")`.
- A data form registered at runtime needs `predicates()` too.

### batch

```ts
import { createModule, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";

const users = createModule("users", {
  schema: {
    facts: { loaded: t.number() },
    derivations: {},
    events: {},
    requirements: { LOAD: { id: t.string() } },
  },
  init: (facts) => {
    facts.loaded = 0;
  },
  resolvers: {
    load: {
      requirement: "LOAD",
      // 1.35: batch: { enabled: true, windowMs: 10 }
      batch: batch({ windowMs: 10 }),
      resolveBatch: async (requirements, context) => {
        context.facts.loaded += requirements.length;
      },
    },
  },
});
```

- Options: `windowMs` (default 50, as in 1.35), `maxSize` and `timeoutMs`. With no `maxSize`, a batch still flushes at 10,000. `batch(batch(x))` is `batch(x)`.
- `batch: { enabled: false }` and no `batch:` key need nothing and never throw.
- Batch timing also differs from 1.35. This was approved earlier in the L7 rows and is independent of the import. The window starts at the first add and does not restart. `settle()` and `inspect()` count a running batch. With only `resolve()`, each requirement runs on its own when the window closes (`src/api/batch.ts` header).

### sources

```ts
import { createModule, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";

const clock = createModule("clock", {
  schema: {
    facts: { ticks: t.number() },
    derivations: {},
    events: { tick: {} },
    requirements: {},
  },
  init: (facts) => {
    facts.ticks = 0;
  },
  events: {
    tick: (facts) => {
      facts.ticks += 1;
    },
  },
  sources: {
    // 1.35: timer: { attach: (publish) => { ... } }
    timer: source({
      attach: (publish) => {
        const id = setInterval(() => publish("tick"), 1000);
        return () => clearInterval(id);
      },
    }),
  },
});
```

- `source()` tags the object you pass **in place**, with two non-enumerable keys, and returns that same object. A class instance's prototype `attach`, and state that `attach` keeps on `this`, work as in 1.35. A frozen def is wrapped in an object whose prototype it is. `source(source(d))` is `source(d)` (`src/api/sources.ts:832-857`).
- Inside `createModule`, a gate's facts argument is typed `any`, because TypeScript does not carry the module's facts into a nested generic call. Type it with `source<Facts>(...)`.

### predicates

```ts
import { createModule, createSystem, t } from "@directive-run/core";
import { predicates } from "@directive-run/core/predicates";

const counter = createModule("counter", {
  schema: {
    facts: { hits: t.number() },
    derivations: {},
    events: {},
    requirements: { ALERT: {} },
  },
  init: (facts) => {
    facts.hits = 0;
  },
  constraints: {
    busy: { when: { hits: { $gte: 2 } }, require: { type: "ALERT" } },
  },
  resolvers: {
    alert: { requirement: "ALERT", resolve: async () => {} },
  },
});

const system = createSystem({ module: counter, predicates: predicates() });
```

- The data forms are a constraint's object `when`, an effect's object `on` (with no `deps`), an event's `patch` (with no `handler`), and a derivation's object `compute`. Function forms need nothing.
- The predicate tools (`evaluatePredicate`, `validatePredicate` and the compilers) stay root exports.
- Without `predicates()`, development names the definition: `constraint "busy" of module "counter" needs it`. In 1.35 an effect's data `on` quietly became auto-tracked, and a constraint's data `when` threw a `TypeError` the default error boundary likely swallowed [F13].

### worker

A feature value cannot cross `postMessage`, so the worker file passes the features its modules need.

```ts
import { dynamic } from "@directive-run/core/dynamic";
import { predicates } from "@directive-run/core/predicates";
import { handleWorkerMessages } from "@directive-run/core/worker";

handleWorkerMessages({ predicates: predicates(), dynamic: dynamic() });
```

The worker installs `inspect()` and `distributable()` itself. It builds `history()` from the INIT config's 1.35-style `history` data (`src/adapters/worker.ts:840-856`). The codemod adds these options.

### Plugins

```ts
import { createSystem } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { meta } from "@directive-run/core/meta";
import { clobberLoopPlugin } from "@directive-run/core/plugins";

const system = createSystem({
  module,
  inspect: inspect(),
  meta: meta(),
  plugins: [clobberLoopPlugin().plugin],
});
```

**A missing plugin requirement is logged, not thrown.** `createSystem` succeeds. The plugin's `onInit` throws `featureMissing`, the system logs it as `[Directive] Plugin error:` (hook `onInit`), and the plugin does nothing after that. This was checked by a runtime probe (`src/api/plugins.ts:111-127`). Watch the console when you upgrade an app that uses these plugins.

| Plugin | Needs | Row |
|---|---|---|
| `devtoolsPlugin()` | `inspect()` for the inspection panel; `meta()` to show definition meta | F17 |
| `clobberLoopPlugin()` | `inspect()` and `meta()` | F18 |
| `clobberAlertPlugin()` | `meta()` | F19 |
| `createAuditLedger()` | `observe()`, `inspect()`, and `meta()` unless `capturePII: true` | F20 |

## The codemod: `directive migrate 2`

**Availability:** the command ships with `@directive-run/cli` 2.0.0: `npx @directive-run/cli migrate 2 <paths>`. From a checkout of this repository you can also run a build of it: `pnpm --filter @directive-run/cli build`, then `node packages/cli/dist/cli.js migrate 2 <paths>`.

```sh
directive migrate 2               # rewrite the current directory in place
directive migrate 2 src           # or pick files, directories or globs
directive migrate 2 --dry-run     # print a summary, write nothing
directive migrate 2 --check       # write nothing; exit 1 if anything would change
```

| Flag | What it does |
|---|---|
| `--dry-run` | Prints each file it would change, with the row and line, and writes nothing. |
| `--check` | Writes nothing. Exits 1 if any file would change, and 0 when the code is already migrated. Use it in CI. |
| `--scope project` | The default. A use it cannot trace to one system adds that feature to every `createSystem` in the run. |
| `--scope file` | Each file is migrated on its own, so an untraced use only adds the feature to systems in the same file. Use it for test suites where every file builds its own systems. |
| `--root <dir>` | The project root for `tsconfig.json` and report paths. The default is the current directory. |

It skips `node_modules`, `dist` and `.d.ts` files. It does not parse `.vue` or `.svelte` files: it lists them as skipped, and you migrate their `<script>` blocks by hand. It is **idempotent** – safe to run twice. The second run changes nothing.

A real run on a small 1.35 file:

```text
$ directive migrate 2 src --dry-run
src/app.ts  +3 -1  rows: F1, F4
  10: auto F1 history: true -> history: history()
  10: auto F4 trace: {…} -> trace({…})
1 of 1 files would change (dry run, nothing written); 0 TODO(directive-2) lines
```

That run added no `inspect()` for the file's `system.inspect()` call, because `trace()` brings `inspect()` with it.

### Reading the TODO lines

Anything the codemod cannot prove gets a comment that starts with `TODO(directive-2):` and gives the reason. There are two kinds.

**1. Over-added feature.** It could not trace a use to one system (a system passed in as a parameter, `system[k]`, or `any`), so it added the feature to every system. This costs bytes, never correctness. Delete the import if that system never uses the member.

```ts
// TODO(directive-2): added inspect() because inspect is used in src/debug.ts and could not be traced to one system; remove if this system never uses it
```

Library code that takes a system as a parameter gets one line at the function that uses it:

```ts
// TODO(directive-2): the system passed in as `system` uses inspect; every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect"
```

**2. Needs a human.** A non-literal option, a spread or computed definition, or a read that used to be `null`. Fix it using the row in the break list.

```ts
// TODO(directive-2): `history: isDev` is not a literal; 2.0 takes history() from "@directive-run/core/history" (e.g. `cond ? history() : undefined`)
// TODO(directive-2): `history` is not configured on this system: in 2.0 reading it throws (1.35 gave null); add `history: history()` to createSystem or probe with hasFeature(system, history)
```

## Other behaviour you may notice

- **`await system.events` no longer hangs.** The events view is not a thenable, so awaiting it resolves at once (#459).
- **Unconfigured members are hidden.** `Object.keys(system)` and `{ ...system }` do not list them, and reading one throws. This is by design.
- **Install order is fixed.** Features install in the engine's order, not the order you write the keys [§2.2].
- **`@directive-run/core/internals` lost 13 exports.** That entry never had a semver promise. These are gone in 2.0: `createEngine`, `createDerivationsManager`, `createConstraintsManager`, `createResolversManager`, `createSourcesManager`, `createPluginManager`, `createErrorBoundaryManager`, `createRetryLaterManager`, `withTracking`, `withoutTracking`, `trackAccess`, `isTracking` and `getCurrentDeps`. Build systems with `createSystem` and its feature imports instead. The root entry `@directive-run/core` removed nothing.
- **Adapters** (react, vue, svelte, solid, lit) pass feature values straight to `createSystem`. `useHistory` and `useTrace` keep returning `null` when the feature is absent [Q10]. `useInspect` needs `inspect()`.

## Sizes

All numbers are production builds with esbuild, minified and gzipped, printed by `node packages/core-next/scripts/size.mjs` on the 2.0.0 release branch (run 2026-12-12, exit 0). Both engines are built the same way. The one difference is that 2.0's build mangles private member names and 1.35's does not, which accounts for part of the gap.

| App | 1.35 | 2.0 | Change |
|---|---|---|---|
| Real minimal app, no features (`minimal-app` fixture) | 49,463 B | 32,028 B | 35.2% smaller |
| Minimal fixture | 49,313 B | 31,884 B | 35.3% smaller |
| Aperture lab app | 53,871 B | 36,800 B | 31.7% smaller |
| The real minimal app with every feature turned on | – | 46,619 B | – |
| Engine floor, no optional part at all | – | 11,392 B | – |

**In plain terms:** the smallest real app drops from about 49 KB to about 32 KB. Even with every feature on, it stays below 1.35, because 1.35 has no switch: every 1.35 app carries every part.

**The B4 measurement (#477) agrees.** On the same app before the final landing: 49,463 B on 1.35 and 31,980 B on 2.0 (esbuild, from source, gzip). With Vite on built packages: 46,265 B and 31,630 B, 31.6% smaller. The 2.0.0 figure above is 48 B larger than at B4. Your app will differ.

### What the codemod follows (after option A)

The codemod traces a definition to the systems it reaches, through helpers, and rewrites or flags what it finds. Each line below was re-run on a small sample against a build of the codemod (`packages/cli/dist/cli.js`).

- **Helper parameters.** If a helper's parameter reaches a module definition, the codemod follows it even when the helper also uses the parameter for something else (for example `if (flag) console.log(mod.id)`). A call argument it cannot follow gets its own TODO at that call. Before, the whole helper got one TODO.
- **Sources.** A local factory whose calls sit in a `sources:` map that is passed to a helper is wrapped in `source()`. So is a `const` that holds a source definition, wrapped once where it is declared (F11).
- **`derive.register` and `derive.assign`.** They are checked when the container is cast, as in `(system.derive as any).register(...)` or `(<any>system.derive).register(...)`. A `compute` that is a non-function literal (`null`, `42`, a string or an array) needs `predicates()`, as in 1.35's data path (F13). The codemod adds it to the system. A definition it cannot see gets a TODO at the call.
- **Cast dynamic members (F9).** A dynamic member reached through a cast, such as `(system.derive as any).register(...)`, `(<any>system).derive.register(...)`, `as unknown as X`, `satisfies X` or `system.derive!`, gets `dynamic()` on its system exactly as the plain call does, or the same TODO when the system cannot be traced. Checked by the migrate-2 tests from #492, every cast form against every container and method.
- **`assertDynamic` and `assertNotDynamic`** from `@directive-run/core/testing` need `dynamic()` on the system they check (F9). The codemod adds it, or leaves a TODO when it cannot trace the system.
- **Tags need `meta()` (F7).** A module that declares tags (`t.x().meta({ tags })` or `meta: { tags }`) gets `meta: meta()` on every `createSystem` it reaches. The reason: tags drive redaction, and 2.0 checks them only when the system configures `meta()`. When the module cannot be traced to its systems, the codemod leaves a TODO telling you to add `meta: meta()` to every `createSystem` built from it.

## Known limits

| Limit | What it means for you |
|---|---|
| **`@directive-run/ai` needs parts on systems you build** | The orchestrators add the parts their options need. On a system you build yourself, `createFactPIIGuardrail()` needs `meta: meta()`: without it the guardrail throws `E_FEATURE_MISSING` naming `meta()` when the system starts (logged as a plugin error, see "Plugins"), where before it let writes through unredacted. Its `guardrail.blocked` events need `observe: observe()`, and so does `attachSourcesToOtel()`. ai's peer range is `^2.0.0`. |
| **query and sources wrap their own defs** [Q11] | `@directive-run/query` and `@directive-run/sources` wrap the defs they return in `source()`, and their core peer range is `^2.0.0`. Their users change nothing, and wrapping again is harmless. |
| **TypeScript 5.4 or newer for `source()`** | `source()`'s return type uses `NoInfer`, which arrived in TypeScript 5.4 (`src/api/sources.ts:848-850`). This guide's examples were checked with 5.9.3. |
| **No compile-time check for data forms** | `createModule` drops definition detail, and changing 1.35's signature is out of scope. The `predicates()` check is at runtime only. |
| **Codemod limits D1 to D8** | Found in the R5 dry runs on five real apps. D1 to D4 are fixed in 2.0.0 and D5 is reduced. See the next table. |

| Id | Codemod limit | Status in 2.0.0 |
|---|---|---|
| D1 | A module name that is not a literal was read as the definition, giving a stray F13 TODO | Fixed. Re-checked with a probe: no TODO |
| D2 | A system made by an imported factory was not traced, giving a stray F5 TODO | Fixed. Re-checked: the factory gets `inspect()`, no TODO |
| D3 | A local helper that returns a source literal was not traced, giving TODOs instead of a wrap | Fixed. Re-checked: `source()` is added inside the helper. Local factories in a sources map passed to a helper, and a `const` holding a source definition, are wrapped too |
| D4 | A non-Directive function named like a Directive one (your own `createTestSystem`) got a TODO | Fixed. Re-checked: no TODO |
| D5 | Library code that takes a system as a parameter gets many near-identical TODOs | Reduced further. A helper parameter that reaches a module definition is followed even when the helper uses it elsewhere too, and an argument it cannot follow gets a TODO at that call. Untraceable uses still add the feature to every system in the run. Settle it once per library |
| D6 | An exported factory that returns a plain `SourceDef` is not flagged | Still present, by design: it sits outside any `sources:` map. Its users get a TODO at their own `sources:` entry. Wrap the return value in `source()` in the factory |
| D7 | Added imports may land after relative imports, and edited lines can pass 90 characters | Not re-checked. Run your formatter and linter after the codemod |
| D8 | A dynamic member reached through an alias (`const d = system.derive as any; d.register(...)`), through element access (`system.derive["register"](...)`) or inside a helper whose parameter is typed `any` and not named like a system gets neither `dynamic()` nor a TODO | Still present (found by the #492 review). The call throws `dynamic is not configured` at run time, which names the fix: add `dynamic: dynamic()` to that system |

## Not changing in 2.0

These are deferred. Do not expect them in 2.0:

- No other API cleanups (the plan's P1 to P9 and B1 to B9 beyond what feature imports need).
- No `transaction()` and no `why()`.
- Effects, reconcile, defaults, plugins, development validation, the error boundary, `getSnapshot`, `tickMs` and plugin hook names stay as in 1.35.

## How this guide was checked

- **Code samples:** every TypeScript block was extracted into a scratch project and type-checked with TypeScript 5.9.3 against the 2.0 engine's built declarations during the 2.0 work. Blocks that use `module` were checked with a small module declared ahead of them. The 1.35 lines appear as comments.
- **Runtime claims:** the error messages, the plugin logging, `history: false`, hidden members and `await system.events` were checked by a Node probe against core-next's development and production builds. The data-form check no longer depends on the order systems are built in: `src/__tests__/b6-predicates-own-copy.test.ts` builds systems from one module in both orders, on source and on both builds.
- **Codemod output:** the dry-run and TODO lines above are real output from a build of `packages/cli/dist/cli.js`. `--check` exited 0 after a run. The dry run in "The codemod" was re-run on the 2.0.0 release branch on 2026-12-12 and printed the same lines. The "What the codemod follows" section, the D3 and D5 rows and the codemod cells of rows F7, F9, F11 and F13 were re-run on 5-line samples against later builds; `--check` exited 0 after each run.
- **Sizes:** `node packages/core-next/scripts/size.mjs` on the 2.0.0 release branch, run 2026-12-12, exit 0.

## Sources

Rows of the feature-imports RFC (B5), approved by the owner on 2026-12-05:

- **Break rows:** F1, F2, F3, F4, F5, F6, F7, F9, F10, F11, F12, F13, F14, F15, F16, F17, F18, F19, F20 (widened by the owner, "f20 yes"), F21. F8 was dropped.
- **Decisions:** Q1 (one key per feature), Q2 (no root re-export), Q3 (restore stays built in), Q4 (permissive default type), Q5 (`/source` is singular), Q6 (`trace()` brings `inspect()`), Q9 (three separate imports), Q10 (reads throw; adapters keep `null`), Q11 (query and sources wrap their own defs).
- **Sections:** §1.1 (internal consumers), §2.2 (the Feature interface), §2.3 (compile-time and runtime errors), §5.2 (codemod rules).
