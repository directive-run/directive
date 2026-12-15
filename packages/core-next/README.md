# @directive-run/core

[![npm](https://img.shields.io/npm/v/@directive-run/core?color=%236366f1)](https://www.npmjs.com/package/@directive-run/core)
[![downloads](https://img.shields.io/npm/dm/@directive-run/core)](https://www.npmjs.com/package/@directive-run/core)
[![bundle size](https://img.shields.io/bundlephobia/minzip/@directive-run/core)](https://bundlephobia.com/package/@directive-run/core)
[![CI](https://img.shields.io/github/actions/workflow/status/directive-run/directive/ci.yml?branch=main&label=CI)](https://github.com/directive-run/directive/actions)
[![license](https://img.shields.io/npm/l/@directive-run/core)](https://github.com/directive-run/directive/blob/main/LICENSE)

Constraint-driven runtime for TypeScript. Declare requirements, let the runtime resolve them.

- **Auto-tracking derivations** &ndash; computed values that track their own dependencies, no manual dep arrays
- **Typed constraint/resolver cycle** &ndash; constraints declare what must be true, resolvers make it true
- **Events** &ndash; typed event handlers with payloads for imperative actions
- **Plugin architecture** &ndash; logging, devtools, persistence, and custom lifecycle hooks
- **Framework adapters** &ndash; first-class bindings for React, Vue, Svelte, Solid, and Lit

## Install

```bash
npm install @directive-run/core
```

This README describes Directive 2.0. In 2.0 the optional parts of a system
(history, trace, inspect, observe, meta, dynamic definitions, distributable
snapshots, data-form definitions, module sources and resolver batching) are
imports you pass to `createSystem`. A part you do not import is not in your
bundle. The quick start below uses none of them.

Upgrading from 1.x: read the
[migration guide](https://github.com/directive-run/directive/blob/main/packages/core-next/MIGRATION.md),
then run the codemod on your source:

```bash
npx @directive-run/cli migrate 2 src
```

It rewrites 1.x options to the 2.0 imports and leaves a
`// TODO(directive-2)` comment wherever it cannot decide. Search for those
lines and settle each one, then run `tsc --noEmit` and your tests.

## Quick Start

```typescript
import { createModule, createSystem, t } from "@directive-run/core";

const counter = createModule("counter", {
  schema: {
    facts: { count: t.number() },
    derivations: { doubled: t.number() },
    events: { increment: {}, reset: {} },
    requirements: {},
  },

  init: (facts) => {
    facts.count = 0;
  },

  derive: {
    doubled: (facts) => facts.count * 2,
  },

  events: {
    increment: (facts) => {
      facts.count += 1;
    },
    reset: (facts) => {
      facts.count = 0;
    },
  },
});

const system = createSystem({ module: counter });
system.start();

system.events.increment();
console.log(system.facts.count);     // 1
console.log(system.read("doubled")); // 2
```

## Derived State

Derivations auto-track which facts they read. No dependency arrays, no manual subscriptions. Derivations can depend on other derivations for composition:

```typescript
const app = createModule("app", {
  schema: {
    facts: { items: t.array<string>(), filter: t.string() },
    derivations: {
      filtered: t.array<string>(),
      count: t.number(),
      summary: t.string(),
    },
    events: {},
    requirements: {},
  },

  init: (facts) => {
    facts.items = ["apple", "banana", "avocado"];
    facts.filter = "a";
  },

  derive: {
    filtered: (facts) => facts.items.filter((i) => i.startsWith(facts.filter)),
    count: (_facts, derived) => derived.filtered.length,
    summary: (_facts, derived) => `${derived.count} items match`,
  },
});
```

## Constraints and Resolvers

The constraint/resolver cycle is the core of Directive. Constraints declare _what_ must be true. Resolvers declare _how_ to make it true. The runtime connects them automatically.

```typescript
import { createModule, createSystem, t } from "@directive-run/core";

const userModule = createModule("user", {
  schema: {
    facts: {
      userId: t.string().nullable(),
      profile: t.object<{ name: string }>().nullable(),
    },
    derivations: {},
    events: { login: { userId: t.string() } },
    requirements: { FETCH_PROFILE: { userId: t.string() } },
  },

  init: (facts) => {
    facts.userId = null;
    facts.profile = null;
  },

  events: {
    login: (facts, payload) => {
      facts.userId = payload.userId;
    },
  },

  constraints: {
    needsProfile: {
      when: (facts) => facts.userId !== null && facts.profile === null,
      require: (facts) => ({ type: "FETCH_PROFILE", userId: facts.userId! }),
    },
  },

  resolvers: {
    fetchProfile: {
      requirement: "FETCH_PROFILE",
      retry: { attempts: 3, backoff: "exponential" },
      resolve: async (req, context) => {
        const res = await fetch(`/api/users/${req.userId}`);
        context.facts.profile = await res.json();
      },
    },
  },
});

const system = createSystem({ module: userModule });
system.start();

// Dispatching login sets userId, which triggers the constraint,
// which emits the requirement, which the resolver fulfills automatically.
system.events.login({ userId: "u-123" });
```

## Events

Events provide typed imperative actions with payloads. Define them in your schema and handle them with `events`:

```typescript
events: {
  addItem: (facts, payload: { name: string; price: number }) => {
    facts.items = [...facts.items, { name: payload.name, price: payload.price }];
  },
  removeItem: (facts, payload: { id: string }) => {
    facts.items = facts.items.filter((i) => i.id !== payload.id);
  },
},

// Typed and autocompleted:
system.events.addItem({ name: "Widget", price: 9.99 });
```

## Framework Adapters

| Package | Framework | Reactivity Model |
|---------|-----------|-----------------|
| [`@directive-run/react`](https://www.npmjs.com/package/@directive-run/react) | React 18+ | `useSyncExternalStore` hooks |
| [`@directive-run/vue`](https://www.npmjs.com/package/@directive-run/vue) | Vue 3+ | `Ref` / `ShallowRef` composables |
| [`@directive-run/svelte`](https://www.npmjs.com/package/@directive-run/svelte) | Svelte 4+ | `Readable` stores |
| [`@directive-run/solid`](https://www.npmjs.com/package/@directive-run/solid) | Solid.js 1+ | `Accessor` signals |
| [`@directive-run/lit`](https://www.npmjs.com/package/@directive-run/lit) | Lit 3+ | `ReactiveController` classes |

## Optional Parts

Pass each part you use to `createSystem` under its own key:

```ts
import { createSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { inspect } from "@directive-run/core/inspect";

const system = createSystem({
  module: counter,
  history: history({ maxSnapshots: 50 }),
  inspect: inspect(),
});

system.history.goBack();
system.inspect();
```

| You use | Pass to `createSystem` | Import from |
|---------|------------------------|-------------|
| `system.history`, `system.onHistoryChange` | `history: history()` | `@directive-run/core/history` |
| `system.trace` | `trace: trace()` (brings `inspect()` with it) | `@directive-run/core/trace` |
| `system.inspect()` | `inspect: inspect()` | `@directive-run/core/inspect` |
| `system.observe()` | `observe: observe()` | `@directive-run/core/observe` |
| `system.meta`, and tags that drive redaction | `meta: meta()` | `@directive-run/core/meta` |
| `register`, `assign`, `unregister`, `call`, `isDynamic`, `listDynamic` | `dynamic: dynamic()` | `@directive-run/core/dynamic` |
| `getDistributableSnapshot()`, `watchDistributableSnapshot()` | `distributable: distributable()` | `@directive-run/core/distributable` |
| Definitions written as data, such as `when: { count: { $gt: 5 } }` | `predicates: predicates()` | `@directive-run/core/predicates` |

Two parts wrap one definition instead of going to `createSystem`: `source(def)`
from `@directive-run/core/source` around each module `sources:` entry, and
`batch({ ... })` from `@directive-run/core/batch` for a resolver's batching.

Using a member of a part you did not pass throws an error with code
`E_FEATURE_MISSING` whose message names the import. Calling it is also a
type error. To check for a part without throwing, use
`hasFeature(system, history)` from `@directive-run/core`.

`restore()`, `getSnapshot()`, `registerModule()` and plugins stay built in.

## Subpath Exports

| Import | Purpose |
|--------|---------|
| `@directive-run/core` | Core runtime &ndash; modules, systems, schema types, `hasFeature` |
| `@directive-run/core/history`, `/trace`, `/inspect`, `/observe`, `/meta`, `/dynamic`, `/distributable`, `/predicates`, `/source`, `/batch` | The optional parts above, one import each |
| `@directive-run/core/plugins` | Logging, devtools, persistence, observability, circuit breaker |
| `@directive-run/core/testing` | Mock resolvers, fake timers, assertion helpers |
| `@directive-run/core/migration` | Redux/Zustand/XState migration helpers |
| `@directive-run/core/worker` | Web Worker support |
| `@directive-run/core/adapter-utils` | Shared utilities for building framework adapters |

## Observability

A system built with `observe: observe()` (from `@directive-run/core/observe`) exposes a typed `system.observe(observer)` stream – one listener receives every observation event with full TypeScript narrowing on `event.type`. Source-publish, source-drop, fact-change, constraint evaluation, requirement lifecycle, resolver lifecycle, and effect runs all flow through the same channel.

```ts
const unsubscribe = system.observe((event) => {
  if (event.type === "source.publish") {
    log("source published:", event.id, event.eventName);
  } else if (event.type === "source.drop") {
    // Pairs with `source.publish` so observers see both halves of the
    // publish path without polling `inspect().sources[i].dropCount`.
    // `reason` is the shared `SourceDropReason` union.
    log("source dropped:", event.id, event.eventName, event.reason);
  }
});
```

For plugin authors, the same hooks are available on `Plugin`:

```ts
import type { Plugin, SourceDropReason } from "@directive-run/core";

const alerter: Plugin = {
  name: "drop-alerter",
  onSourceDrop(id, moduleId, eventName, reason: SourceDropReason) {
    if (reason === "coalesced") metrics.incr("source.coalesce", { id });
    if (reason === "blocked-event-name") logger.error({ id, eventName });
  },
};
```

The `SourceDropReason` union is the single source of truth for drop reasons – `SystemInspection.sources[i].lastDropReason`, the `Plugin.onSourceDrop` hook signature, and the `source.drop` observation-event variant all reference the same type. Adding a new reason in one place flows to all three at compile time.

## Why Directive?

- **Declarative over imperative** &ndash; describe what your system needs, not how to wire it up. Constraints and resolvers replace manual data-fetching orchestration.
- **Auto-tracking over manual subscriptions** &ndash; derivations detect their own dependencies at runtime. No selector functions, no dependency arrays, no stale closures.
- **Constraint-driven over event-driven** &ndash; instead of chaining events to coordinate async work, declare constraints that the runtime satisfies automatically with retry, batching, and error boundaries.
- **Framework-agnostic core** &ndash; one state layer, five framework adapters. Move between React, Vue, Svelte, Solid, and Lit without rewriting your state logic.

## Related Blog Posts

- [Introducing Directive](https://directive.run/blog/introducing-directive) – the vision behind constraint-driven state management
- [Constraint-Driven Architecture](https://directive.run/blog/constraint-driven-architecture) – why declaring "what must be true" beats imperative transitions
- [Inside Directive's Reconciliation Loop](https://directive.run/blog/inside-the-reconciliation-loop) – deep-dive into the five-phase reconciliation cycle
- [From Redux to Directive in 10 Minutes](https://directive.run/blog/from-redux-to-directive) – practical migration guide with real auth examples
- [Why State Machines Aren't Enough](https://directive.run/blog/why-state-machines-arent-enough) – when to use state machines vs. constraint-driven systems
- [Your Zustand Store Is Secretly an Imperative State Machine](https://directive.run/blog/zustand-imperative-state-machine) – spotting the inflection point where Zustand stops scaling
- [Stop Writing If-Else Chains for Business Logic](https://directive.run/blog/stop-writing-if-else-chains) – replacing conditional spaghetti with declarative constraints
- [Feature Flags Without a Feature Flag Service](https://directive.run/blog/feature-flags-without-a-service) – reactive feature flags with constraints and derivations
- [Directive on the Server](https://directive.run/blog/directive-on-the-server) – snapshots, signed verification, and audit trails on Node.js

## Documentation

- [Getting Started](https://directive.run/docs/quick-start)
- [API Reference](https://directive.run/docs/api/core)
- [GitHub](https://github.com/directive-run/directive)

## License

MIT

