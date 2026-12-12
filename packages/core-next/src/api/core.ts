/**
 * createModule and createSystem with the 1.35 observable behaviour, built on
 * the new reactive graph.
 *
 * - Facts are graph signals (facts.ts); derivations are graph computeds. A
 *   derivation reading a fact or another derivation is linked by the graph,
 *   and a read pulls exactly what is stale.
 * - 1.35 announces a change before anything recomputes: each derivation that
 *   a write makes stale is reported (`onDerivationInvalidate`) and its
 *   subscribers are notified, then reads recompute lazily. The walk that finds
 *   them follows the graph's own subscriber links.
 * - Effects run in a reconcile pass scheduled on a microtask after a change.
 *
 * Every piece of state belongs to one system (its graph, plugin list and
 * warning caches), except the tracker: facts.ts `sharedTracker` is one for
 * the process, as 1.35's is, and each frame on it restores the one before.
 *
 * Written for size (L0e): system state lives in closure variables (which a
 * minifier shortens) rather than object fields, build-private fields end in
 * `_` (mangled by the build), and the listener and view patterns are the
 * shared helpers in facts.ts. Development-only text sits behind the dev flag.
 */

import isDevelopment from "#is-development";
import { createClock } from "../clock.js";
import { Link, type ReactiveNode } from "../graph.js";
import {
  type Kernel,
  type KernelEvent,
  type KernelOptions,
  createKernel,
} from "../kernel.js";
import type { DefinitionMeta } from "../types/meta.js";
import {
  type Allow,
  BLOCKED_PROPS,
  DERIVATION_DEP_PREFIX,
  LOCKED,
  type Listeners,
  type Tracker,
  type Writer,
  type Writers,
  createFactsProxy,
  createFactsStore,
  describeDep,
  isPrototypeSafe,
  listen,
  sharedTracker,
  view,
  withTracking,
} from "./facts.js";
import type { Predicates } from "./predicate.js";
import type { RequirementWithId } from "./requirements.js";
import type { BatchHost, Batcher } from "./resolvers.js";
import type { SourcesFeature } from "./sources.js";
import type {
  FactChange,
  Facts,
  FactsStore,
  ModuleDefinition,
  ModuleSchema,
  Schema,
  System,
  SystemEvent,
  SystemOptions,
} from "./types.js";

/** Which subsystem produced an error (same union as 1.35). */
export type ErrorSource =
  | "constraint"
  | "resolver"
  | "effect"
  | "derivation"
  | "system";

export class DirectiveError extends Error {
  declare readonly source: ErrorSource;
  declare readonly sourceId: string;
  declare readonly context?: unknown;
  declare readonly recoverable: boolean;
  constructor(
    message: string,
    source: ErrorSource,
    sourceId: string,
    context?: unknown,
    recoverable = true,
  ) {
    super(message);
    // Own fields in the order 1.35 defines them, `name` last.
    Object.assign(this, {
      source,
      sourceId,
      context,
      recoverable,
      name: "DirectiveError",
    });
  }
}

export { createModule } from "./module.js";

/** What happens after an error (1.35's RecoveryStrategy). */
export type Strategy = "skip" | "retry" | "retry-later" | "disable" | "throw";

/**
 * The error boundary's decision (errors.ts): called after the `error` record,
 * before `error.recovery`. `warn` gives the development warning for an error
 * nothing handles.
 */
export type Decide = (
  source: ErrorSource,
  sourceId: string,
  error: unknown,
  wrapped: DirectiveError,
  context: unknown,
  warn: () => void,
) => Strategy;

/** Where records go once the kernel is gone: the plugins part. */
interface Tail {
  deliver_(event: KernelEvent): void;
  wants_(at: string): boolean;
}

interface Derivation {
  id_: string;
  node_: ReactiveNode;
  /** 1.35's stale flag: set by an invalidation, cleared by a compute. */
  stale_: boolean;
  /** Has computed at least once (1.35 creates its state on first read). */
  live_: boolean;
  /** What it read when it last computed (the tracker's set, kept). */
  deps_?: Set<string>;
  /**
   * 1.35's cachedValue: the last value a compute returned. A throw writes
   * none, so after one it is still the value before it (the graph's node
   * holds the error).
   */
  value_?: unknown;
  /**
   * What a membership test (`"id" in derived`) reads: made on the first test,
   * never written. It is the edge a read would leave, without the read that
   * runs the derivation. See `invalidate`.
   */
  asked_: ReactiveNode | null;
  /**
   * An effect's membership key for it, quirk (c): MEMBER_DEP_PREFIX (facts.ts)
   * + the id, made once rather than on every test.
   */
  member_: string;
}

// The graph's Flags bits the core reads (graph.ts), as literals: a const enum
// is inlined at each use, where Flags is an object every bundle would carry.
// l10b-modules.test.ts pins each value to Flags.
// biome-ignore lint/suspicious/noConstEnum: internal, never exported.
const enum F {
  Dirty = 4,
  Running = 16,
  Errored = 512,
}

/**
 * What a part (an opt-in module: effects, plugins, observe, inspect,
 * validation) is handed. Build-private to core-next.
 */
export interface SystemContext {
  readonly kernel: Kernel;
  readonly module: ModuleDefinition<ModuleSchema>;
  readonly system: Record<string, unknown>;
  readonly facts: Facts<Schema>;
  readonly store: FactsStore<any>;
  readonly derived: Record<string, unknown>;
  readonly tracker: Tracker;
  /**
   * Report an error from `source`: returns the strategy for the caller to
   * act on (skip without an error boundary). Under "throw" it throws the
   * DirectiveError instead, after the records, as 1.35 does.
   */
  reportError(
    source: ErrorSource,
    sourceId: string,
    error: unknown,
    context?: unknown,
    /** A run that failed after its own write satisfied its requirement. */
    satisfied?: boolean,
  ): Strategy;
  /** Set by the error boundary part (errors.ts); absent, everything skips. */
  decide_?: Decide;
  /**
   * Set by the batch part (batch.ts) when a resolver batches: the resolvers
   * hand it their run machinery and queue batched requirements with it.
   */
  batch_?: (host: BatchHost) => Batcher;
  /**
   * Set by the history part (history.ts) when history is on: the pass takes
   * its one snapshot through it (L8). `events_` are the events whose dispatch
   * asks for one (null: every event); `snap_` takes one labelled `label`, or,
   * given none, folds the pass into the latest (1.35's refreshLatestSnapshot).
   */
  history_?: { events_: Set<string> | null; snap_(label?: string): void };
  /** Runs `fn` as a history navigation (1.35's withNavigation). */
  nav_(fn: () => void): void;
  /**
   * The core's `wants` and `emit`: after destroy they go straight to the
   * plugins, as 1.35's hooks still fire then (the history part's records).
   */
  wants_(at: string): boolean;
  emit_(at: string, data?: Record<string, unknown>): void;
  /** Ask for a reconcile pass, through the kernel's scheduler. */
  schedule(): void;
  /**
   * Runs `fn`'s writes as one store batch filed as `as`, "hydrate" by
   * default: loaded, not decided by this run (restore, L6; initialize uses
   * it too). A history navigation files its writes as "restore" (L8).
   */
  load_(fn: () => void, as?: string): void;
  /** True while `initialize()` runs: the inits, a plugin's turn, initialFacts and hydrate. */
  readonly init_: boolean;
  /**
   * A first-party plugin's turn inside `initialize()`, after the module inits
   * and before `initialFacts` and hydrate: where the persistence plugin
   * applies saved data ((ai), L6b). Set by the plugin (plugins.ts `scopes`).
   */
  turn_?: () => void;
  /**
   * The last step of `initialize()`, after the inits, the plugin's turn,
   * `initialFacts` and hydrate: fills each fact still `undefined` that
   * declares a `.default()` ((al), L6c). Set by the defaults part.
   */
  fill_?: () => void;
  /**
   * Runs event `type`'s handler with `event` (a source's publish, L5): false
   * when there is none, after the development warning `dispatch` gives.
   */
  fire_(type: string, event: SystemEvent): boolean;
  /** True once `destroy()` has marked the system destroyed. */
  readonly gone_: boolean;
  /**
   * True from start()'s sources seam, after the modules' onStart hooks,
   * until the next stop: a sources part a registerModule installs then is
   * attached at once; before it (inside an onStart hook) the seam attaches
   * it (B6-6).
   */
  seam_?: boolean;
  /** Ends the `tickMs` timer (1.35's evict clears it first). */
  untick_(): void;
  /** 1.35's engine destroyAsync, which its evict awaits. */
  down_(): Promise<void>;
  /**
   * Watch a derivation named in declared deps: every invalidation upstream
   * of it wakes the reader, even while it stays stale (nothing computes it
   * for the reader). 1.35's observed set, for declared deps.
   */
  watch(id: string): void;
  /** Tell settle listeners that `isSettled` may have changed. */
  settled(): void;
  /** The store reports each changing write and its stamp here (reconcile). */
  readonly writers: Writers;
  /**
   * A facts view whose writes carry `writer`'s stamp (a resolver run), each
   * asked of `allow` first when the run is bound (RFC-0003).
   */
  factsFor(writer: Writer, allow?: Allow): Facts<Schema>;
  /**
   * What a derivation read when it last computed: fact keys and prefixed
   * derivation ids (own-write satisfaction follows them to the facts).
   */
  derivationDeps(id: string): ReadonlySet<string> | undefined;
  /**
   * Set by the trace part while the trace is on (L9b): effect runs then list
   * what they read on their `effect.run` record.
   */
  trace_?: unknown;
  /**
   * The trace's pass hook (L9b), set while the trace is on: called with no
   * argument where a pass starts and with 1 where it ends, each after its
   * record, so the trace needs neither record's payload.
   */
  pass_?: (end?: 1) => void;
  /**
   * How many plugins the system starts with, set by the plugins part: 1.35
   * builds the reconcile.end record only with plugins configured
   * (engine.ts:2180), so with none an observer hears no reconcile.end.
   */
  ends_?: number;
  /**
   * The plugins' onInit pass, set by the plugins part and run by the core
   * once every part has run, as 1.35 runs it last (engine.ts:4884–4904): a
   * part after the plugins (the trace) is then already on the system the
   * first plugin's synchronous onInit is handed.
   */
  plugInit_?: () => void;
  /**
   * inspect()'s counters (S3): the derivations watched by name, and the keys
   * written since the last pass began.
   */
  counts_(): [ReadonlySet<string>, ReadonlySet<string>];
  /**
   * L10: each kind's definition hooks, by 1.35's type name: the core's
   * derivation seam here, the parts' (effects, reconcile) as they are built.
   * dynamic()'s registry (dynamic.ts) and withModules drive them, after it writes the module's map.
   */
  kinds_: Record<string, DefHooks>;
  /**
   * The dynamic-definition registry, built at the first call (B6-8): set by
   * `dynamic()` from "@directive-run/core/dynamic", read by modules.ts.
   */
  dyn_?: () => Record<string, Record<string, unknown>>;
  /** modules.ts relink (1.35's updateDependencies): set by withModules. */
  relink_?: (
    node: ReactiveNode,
    old: Set<string> | undefined,
    deps: Set<string>,
  ) => void;
  /** L10b: the event handlers, unwrapped. */
  events_: Record<string, Fn>;
  /** L10b: a pass now (1.35's unregisterModule awaits one, engine.ts:4870). */
  reconcile_(): Promise<void>;
  /** L10b: the meta part's tags for keys the store registers (or drops, untyped). */
  keys_?: (entries: [string, unknown?][]) => void;
  /** L10: builds the reconcile part late, on a system that had no constraint or resolver. */
  l2_?: () => void;
  /** L10: true while a pass runs (1.35's isReconciling). */
  readonly inPass_: boolean;
  /** L10: called once where a pass ends (dynamic()'s queue sets it). */
  end_?: () => void;
  /** L10: tells meta.subscribe's listeners (set by withMeta). */
  metaChanged_?: () => void;
  /**
   * B6-2: freezes a definition's meta as it registers (set by withMeta);
   * without the meta feature, no meta is frozen (F7).
   */
  freeze_?: (meta: DefinitionMeta) => DefinitionMeta | undefined;
  /** L11: the data-form slot (FormOf), filled by withPredicates. */
  form_?: FormOf;
  /** L11: a data form as its function, made at its first call (the seam). */
  lazy_: FormOf;
  /** L11: the predicates part's registration hooks. */
  pred_?: Predicates;
}

/**
 * L11 (the seam): turns a data form, an object `compute` or a `patch`
 * event, into its function. Set by withPredicates; the core reads it at the
 * form's first call, when every part has run.
 */
export type FormOf = (raw: any, key: string, id: string) => Fn;

/** L10: one kind's definition hooks (the registry has written the map first). */
export interface DefHooks {
  add_(id: string, def?: unknown): void;
  replace_(id: string, def?: unknown): void;
  remove_(id: string, def?: unknown): void;
  /** Absent on the resolver's: dynamic.ts calls the resolve itself. */
  call_?(id: string, props?: any): unknown;
  /** Resolvers: drops a definition's key function (1.35's removeRequirementKey). */
  unkey_?(def: unknown): void;
  /** L10b, resolvers: what an unregister waits for. */
  waits_?(ids: string[]): unknown[];
  /** Row (cd), resolvers: the module's runs may not write its keys again. */
  retire_?(ids: string[], keys: ReadonlySet<string>, id: string): void;
  /** L10 (D7): whether one of the kind's definitions depends on `key`. */
  reads_?(key: string): boolean;
}

/** An opt-in part: wires itself in through the kernel's feature registry. */
export type SystemPart = (context: SystemContext) => void;

/** The effects feature as the reconcile pass drives it. */
export interface EffectsFeature {
  /** `nav`: the keys a history navigation restored (L8), or null. */
  runEffectsFast(
    changedKeys: Set<string>,
    nav?: Set<string> | null,
  ): Promise<void> | undefined;
  cleanupAll(): void;
  /** Development: the effect whose body is running now, or null. */
  id_(): string | null;
  /** An effect waits to run again (the "retry" strategy): pass again. */
  reruns_(): boolean;
  /** A pass from an ordinary write: failing effects get their retries back. */
  fresh_(): void;
  /** Every prefixed derivation id an enabled effect reads. */
  observed_(into: Set<string>): void;
}

/** The error boundary (errors.ts) as the lifecycle drives it. */
export interface ErrorsFeature {
  start_(): void;
  /** Ends retry-later polling and drops the waiting entries (1.35). */
  stop_(): void;
  /** A resolver completed: its retry-later budget and entry go. */
  clear_(resolverId: string): void;
}

/** The L2 reconcile feature (reconcile.ts) as the pass drives it. */
export interface ReconcileFeature {
  /** Pass start, before effects. */
  begin_(): void;
  /** After effects: the requirements now (a promise only when it must wait). */
  evaluate_(
    passKeys: Set<string>,
    nav?: Set<string> | null,
  ): RequirementWithId[] | Promise<RequirementWithId[]>;
  /**
   * After a navigation: `restored` (the full evaluation) becomes the
   * baseline; answers the pass's requirements.
   */
  rebase_(
    restored: RequirementWithId[],
    passKeys: Set<string>,
  ): RequirementWithId[] | Promise<RequirementWithId[]>;
  /**
   * Diff, cancel, dispatch; answers what builds the `onReconcileEnd`
   * result, called at once and only when that event is wanted.
   */
  commit_(
    current: RequirementWithId[],
    passKeys: Set<string>,
  ): () => Record<string, unknown>;
  /** A run is in flight: not settled. */
  busy_(): boolean;
  start_(): void;
  stop_(): void;
  /** A due retry-later constraint is asked again in the next pass. */
  dirty_(id: string): void;
  /** Every prefixed derivation id a constraint read last time. */
  observed_(into: Set<string>): void;
  /**
   * A due retry-later resolver's requirement (candidate p): dispatched
   * again, through the requeue set, if it is still raised and not in flight,
   * at most `max` times in a row.
   */
  requeue_(requirementId: string, max: number): void;
  /** The settle-timeout details, around the core's own. */
  details_(core: string[]): string[];
  /** inspect()'s L2 sections, as 1.35 reports them. */
  inspect_(): {
    unmet: RequirementWithId[];
    inflight: { id: string; resolverId: string; startedAt: number }[];
    constraints: Record<string, unknown>[];
    resolvers: Record<string, Record<string, unknown>>;
  };
}

declare module "../kernel.js" {
  interface KernelFeatures {
    /** Added by `withEffects` (effects.ts). */
    effects: EffectsFeature;
    /** Added by `withValidation` (validate.ts); development only. */
    validate: (key: string, value: unknown) => void;
  }
}

type Fn = (...args: any[]) => any;

/** A module's lifecycle hooks (1.35's `ModuleHooks`, the L3 subset). */
type Hooks = {
  [K in "onInit" | "onStart" | "onStop"]?: (system: unknown) => void;
};

/**
 * What the namespaced form (namespaced.ts) adds to the one flat module it
 * hands the core: each module's init and hooks in init order, how its
 * nested `initialFacts` are applied, and the event `tickMs` dispatches.
 */
interface Flat {
  inits_?: Fn[];
  hooks_?: Hooks[];
  load_?: Load;
  tick_?: string;
}

/** Applies loaded facts (`initialFacts`, then `hydrate`'s) through `set`. */
type Load = (
  src: Record<string, unknown>,
  set: (key: string, value: unknown) => void,
  hydrated?: boolean,
) => void;

/** The single-module form's loader (1.35 system.ts:1163–1188). */
const loadFlat: Load = (src, set, hydrated) => {
  if (hydrated && !isPrototypeSafe(src)) {
    if (isDevelopment) {
      console.warn(
        "[Directive] hydrate() data contains potentially dangerous keys. Skipping.",
      );
    }

    return;
  }
  for (const [key, value] of Object.entries(src)) {
    if (!BLOCKED_PROPS.has(key)) {
      set(key, value);
    }
  }
};

/** 1.35 refuses a zero or negative `tickMs` when the system is created. */
export const checkTick = (ms: number | undefined): void => {
  if (ms !== undefined && ms <= 0) {
    throw new Error("[Directive] tickMs must be a positive number");
  }
};

/** A module's definitions by id, each as its function (`fn` or `{ [key]: fn }`). */
const defsOf = (
  src: Record<string, unknown> | undefined,
  key: string,
  lazy: FormOf,
): Record<string, Fn> => {
  const out: Record<string, Fn> = {};
  for (const [id, raw] of Object.entries(src ?? {})) {
    const fn = typeof raw === "function" ? raw : (raw as any)?.[key];
    if (
      key === "compute" &&
      typeof raw === "object" &&
      fn !== undefined &&
      typeof fn !== "function" &&
      (typeof fn !== "object" || fn === null)
    ) {
      // 1.35's message: a data form must be a predicate or template object.
      throw new Error(
        `[Directive] memoizePredicate: predicate must be a plain object or array; got ${typeof fn}`,
      );
    }
    if (
      isDevelopment &&
      key === "handler" &&
      fn !== undefined &&
      typeof raw === "object" &&
      Object.hasOwn(raw as object, "patch")
    ) {
      console.warn(
        `[Directive] event "${id}": both \`handler\` and \`patch\` provided — using \`handler\` (patch is ignored).`,
      );
    }
    // L11: a data form (an object compute, or a patch event).
    out[id] =
      typeof fn === "object" || (fn === undefined && (raw as any)?.patch)
        ? lazy(raw, key, id)
        : (fn as Fn);
  }

  return out;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A promise that settles after one microtask. */
const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));
/**
 * Counts derivation reads from a tracked frame outside the reading system's
 * graph, so `compute` sees whether its body made one. Module-wide, as the
 * tracker is: the read happens in the other system.
 */
let crossed = 0;
type Linker = { track_(node: ReactiveNode): void };

/**
 * A system on its own kernel (a new one per system; `kernel` options can
 * share a scheduler or clock). Without parts it has facts, derivations,
 * events, subscriptions and the reconcile pass; each part adds a feature.
 * The 1.35 `createSystem` (system.ts) passes them all.
 */
/**
 * 1.35's validateKeys, a security boundary that runs in every environment:
 * a blocked key in any section, and (`dollar`) a schema key starting with
 * "$". createSystem, the namespaced layer (no "$" check) and registerModule
 * (1.35's shorter text, `tail` "") share it.
 */
/** The sections 1.35's validateKeys walks, in its order. */
const SECTIONS = [
  "schema",
  "events",
  "derive",
  "effects",
  "sources",
  "constraints",
  "resolvers",
];
export function validateKeys(
  id: string,
  mod: Record<string, any>,
  facts: object | undefined,
  dollar?: unknown,
  tail = " This could indicate a prototype pollution attempt.",
): void {
  for (const section of SECTIONS) {
    const obj = section === "schema" ? facts : mod[section];
    for (const key of obj ? Object.keys(obj) : []) {
      if (BLOCKED_PROPS.has(key)) {
        throw new Error(
          `[Directive] Security: Module "${id}" has dangerous key "${key}" in ${section}.${tail}`,
        );
      }
      if (dollar && section === "schema" && key[0] === "$") {
        throw new Error(
          `[Directive] Module "${id}" has schema key "${key}" starting with "$". Keys starting with $ are reserved for internal accessors ($store, $snapshot).`,
        );
      }
    }
  }
}

/**
 * Development: subscribe() and watch() name an unknown key. At module scope,
 * so a production build, where nothing calls it, drops it.
 */
const warnUnknown = (method: string, id: string) =>
  console.warn(`[Directive] ${method}: unknown key "${id}"`);

export function createSystemCore<const M extends ModuleSchema>(
  options: SystemOptions<M>,
  parts: readonly SystemPart[] = [],
  kernelOptions?: KernelOptions,
): System<M> {
  const module = options.module as ModuleDefinition<ModuleSchema> & Flat;
  if (!module) {
    throw new Error(
      `[Directive] createSystem requires a module. Got: ${typeof module}`,
    );
  }
  const tickMs = options.tickMs;
  if (!module.load_) {
    // The namespaced form checks it in createSystem, before its module
    // checks (1.35's order), so a flattened module is not checked twice.
    checkTick(tickMs);
  }
  const load = module.load_ ?? loadFlat;
  if (
    !module.load_ &&
    options.initialFacts &&
    !isPrototypeSafe(options.initialFacts)
  ) {
    throw new Error(
      "[Directive] initialFacts contains potentially dangerous keys (__proto__, constructor, or prototype). This may indicate a prototype pollution attack.",
    );
  }
  const hooks_ = module.hooks_ ?? (module.hooks ? [module.hooks as Hooks] : []);
  const schema = (module.schema?.facts ?? {}) as Record<string, unknown>;
  validateKeys(module.id, module, schema, 1);
  if (isDevelopment) {
    if (Object.keys(module.crossModuleDeps ?? {}).length) {
      console.warn(
        "[Directive] Single module mode ignores crossModuleDeps. Use multiple modules if cross-module access is needed: createSystem({ modules: { ... } })",
      );
    }
    for (const key in schema) {
      if (module.derive && Object.hasOwn(module.derive, key)) {
        console.warn(
          `[Directive] "${key}" exists as both a fact and a derivation. They are tracked separately and will not invalidate each other, but two things one name apart are hard to read — consider renaming one.`,
        );
      }
    }
  }
  /** L11, the seam: read at the first call, when withPredicates has run. */
  const lazy: FormOf = (raw, key, id) => {
    let fn: Fn | undefined;

    return (...args) =>
      (fn ??= context.form_!(raw, key, id))(
        ...(raw.scope_ ? raw.scope_(...args) : args),
      );
  };
  const deriveDefs = defsOf(module.derive, "compute", lazy);
  const eventDefs = defsOf(module.events, "handler", lazy);
  // The event `tickMs` dispatches: the first module's with a `tick` event.
  // (`load_` marks the namespaced form; a quoted "tick_" would not be mangled.)
  const tickKey = module.load_
    ? module.tick_
    : "tick" in eventDefs
      ? "tick"
      : undefined;
  if (isDevelopment && tickMs && !tickKey) {
    console.warn(
      module.load_
        ? `[Directive] tickMs is set to ${tickMs}ms but no module defines a "tick" event handler.`
        : `[Directive] tickMs is set to ${tickMs}ms but module has no "tick" event handler.`,
    );
  }

  // 1.35 reports wall-clock times (a run's startedAt, a constraint's
  // lastActiveAt): a system's own real clock reads Date.now, as the timer
  // facts' default clock does (api/clock.ts).
  const kernel = createKernel(
    kernelOptions?.clock || kernelOptions?.parent
      ? kernelOptions
      : { ...kernelOptions, clock: createClock({ now: () => Date.now() }) },
  );
  const { graph, hooks, clock } = kernel;
  const features = kernel.features as {
    effects?: EffectsFeature;
    reconcile?: ReconcileFeature;
    validate?: (key: string, value: unknown) => void;
    plugins?: Tail;
    errors?: ErrorsFeature;
    sources?: SourcesFeature;
    /** The batch part (batch.ts): run every batch queue now. */
    batch?: () => void;
  };
  // Shared by every system (facts.ts `sharedTracker`), as 1.35's is.
  const tracker = sharedTracker;
  /**
   * After destroy the kernel's stream is gone, but as in 1.35 plugins and
   * observers still hear writes: records go straight to the plugins.
   */
  let tail: Tail | null = null;
  /**
   * True when a record of kind `at` has a reader now (P3): every emitter on
   * a hot path asks first, so a record (and its closure) nobody's hook
   * reads is never built.
   */
  const wants = (at: string) => (tail ? tail.wants_(at) : hooks.wants(at));
  /** One record on the kernel's stream, for plugins and observers alike. */
  const emit = (at: string, data?: Record<string, unknown>) =>
    tail
      ? tail.deliver_({ ...data, t: clock.now(), seq: 0, sys: kernel.id, at })
      : hooks.emit(at, data);

  let running = false;
  let initializing = false;
  let initialized = false;
  let destroyed = false;
  /** Set where the first completed pass ends (1.35 engine.ts:2201–2207). */
  let ready = false;
  let readyPromise: Promise<void> | null = null;
  let readyResolve: (() => void) | null = null;
  /** What `hydrate()` loaded, applied by the next initialize. */
  let hydrated: Record<string, unknown> | null = null;
  /** Development: `hydrate()` loaders not yet settled ((ah)'s warning). */
  let loading = 0;
  /** The pending `tickMs` timer on the kernel clock; 0 when none. */
  let tickTimer = 0;
  let scheduled = false;
  let reconciling = false;
  // 1.35's effect-chain cut: passes started only by writes made while
  // effects ran are an effect waking itself; after 100 the chain is cut.
  // Writes since the last pass: from an effect, or from elsewhere. The
  // effects phase stays open while the pass awaits its async effects, so a
  // write landing then (a caller's, while an effect awaits) counts as made
  // while effects ran, as in 1.35.
  let effectsOpen = false;
  let writtenByEffect = false;
  let writtenElsewhere = false;
  let chain = 0;
  /** 1.35 starts a chain over on start() and stop(). */
  const resetChain = () => {
    chain = 0;
    chainKeys = null;
    writtenByEffect = writtenElsewhere = false;
    // A navigation made while stopped is not carried into a later pass.
    navWrites = plainWrites = 0;
    restored.clear();
    snapped = false;
  };
  /** The keys the chain's previous pass started with; null outside a chain. */
  let chainKeys: Set<string> | null = null;
  /** In this system's settle: a follow-up pass waits for the next microtask. */
  let inSettle = false;
  let followUpQueued = false;
  /**
   * A part asked for a pass while one ran (a run ended, `disable()`), on a
   * lane other than `micro`. On `micro` the ask is 1.35's scheduleReconcile:
   * dropped if its microtask finds the pass still open.
   */
  let again = false;
  let changedKeys = new Set<string>();
  // --- the history seam (L8; 1.35 engine.ts:734–897) ---------------------
  // A navigation's own writes are filed "restore": their keys skip the
  // changed set and wake effects alone (`restored`). A write made during one
  // (a listener's, or an effect's re-run for one) is the program's and
  // reconciles, but a pass made only of such writes takes no snapshot and
  // re-attaches no gated source. Counted per write, not per key: one
  // ordinary write in the pass still snapshots. Read at the write, since the
  // pass runs after the navigation is over.
  let restored = new Set<string>();
  let navigating = 0;
  /** The effects phase of a pass that carries a navigation. */
  let navEffects = false;
  let navWrites = 0;
  let plainWrites = 0;
  /** The open batch has a navigation's writes (loadAs): else onBatch sorts nothing. */
  let backWrites = 0;
  /** The pass carries only a navigation's writes (set at its start). */
  let follows = false;
  /** In an event handler (1.35's dispatchDepth). */
  let dispatching = 0;
  /** A write or an event asked this pass for a snapshot. */
  let snapAsked = false;
  /** The last pass took or folded a snapshot (1.35's lastPassSnapshotted). */
  let snapped = false;
  /** This pass took or folded one (snapOf); `snapped` at the pass's end. */
  let snapping = false;
  /** Counts a write; true when it was made during a navigation. */
  const noteWrite = () =>
    navigating || navEffects ? !!++navWrites : !++plainWrites;
  /** Development: effects warned for dispatching after a navigation (N8). */
  let warnedNav: Set<string> | undefined;
  const settleListeners = new Set<() => void>();
  const notifySettle = () => settleListeners.forEach((fn) => fn());

  // --- derivations -------------------------------------------------------
  const derivations = new Map<string, Derivation>();
  const byNode = new Map<ReactiveNode, Derivation>();
  const listeners: Listeners = new Map();
  const pending = new Set<string>();
  /**
   * Derivations a constraint or effect named in declared deps
   * (SystemContext.watch) or asked about (the `has` trap); trimmed at each
   * pass end to what one still reads, as 1.35's observed set is.
   */
  const watched = new Set<string>();
  let holdDepth = 0;

  /** Tell the subscribers of every derivation that went stale. */
  const notifyPending = () => {
    if (!pending.size) {
      return;
    }
    const ids = [...pending];
    pending.clear();
    for (const id of ids) {
      listeners.get(id)?.forEach((fn) => {
        try {
          fn();
        } catch (error) {
          console.error("[Directive] Derivation subscriber error:", {
            derivation: id,
            error,
          });
        }
      });
    }
  };

  /**
   * Notifications run on the kernel's `sync` lane: before the write returns,
   * and a listener's own writes get another pass (up to the scheduler's
   * pass limit, 1.35's 100 iterations).
   */
  const release = () => {
    if (--holdDepth > 0 || !pending.size) {
      return;
    }
    if (destroyed) {
      // The kernel is gone, so no settle will come: as in 1.35, writes still
      // reach derivation subscribers, right here.
      notifyPending();

      return;
    }
    try {
      kernel.request("sync");
    } catch (error) {
      if (!pending.size) {
        throw error;
      }
      const remaining = [...pending];
      pending.clear();
      throw new Error(
        `[Directive] Infinite derivation notification loop detected after 100 iterations. Remaining: ${remaining.join(", ")}.${isDevelopment ? " This usually means a derivation listener is mutating facts that re-trigger the same derivation." : ""}`,
      );
    }
  };

  /**
   * Mark stale every live derivation downstream of the written keys: for each
   * fact's subscriber in link order, depth first. A fact nothing in the graph
   * reads allocates nothing here.
   */
  function invalidate(
    keys: readonly (string | object)[],
    root?: ReactiveNode,
  ): void {
    holdDepth++;
    let seen: Set<ReactiveNode> | undefined;
    let told: Set<ReactiveNode> | undefined;
    try {
      for (const key of keys) {
        // A node (L10): its readers are walked as a fact's are.
        for (
          let l = (
            typeof key === "string" ? factNodes.get(key) : (key as ReactiveNode)
          )?.subs;
          l;
          l = l.nextSub
        ) {
          const stack = [l.target];
          seen ??= new Set();
          while (stack.length) {
            const node = stack.pop()!;
            const d = byNode.get(node);
            if (!d || seen.has(node)) {
              continue;
            }
            seen.add(node);
            if (!d.live_ || d.stale_) {
              if (d.stale_ && watched.has(d.id_)) {
                // Still stale, so nothing below it moves, but a body that
                // named it in its deps hears every change upstream (1.35).
                changedKeys.add(DERIVATION_DEP_PREFIX + d.id_);
              }
              if (d.asked_) {
                tell(d.asked_, (told ??= new Set()));
              }
              continue;
            }
            d.stale_ = true;
            // Dirty, not just checked: like 1.35, the next read runs this
            // derivation first and computes what it reads on demand.
            node.flags |= F.Dirty;
            if (wants("derivation.invalidate")) {
              emit("derivation.invalidate", { id: d.id_ });
            }
            pending.add(d.id_);
            // Wakes an effect that read this derivation (and maybe no fact),
            // when one watches it here, as 1.35's drain reports only the
            // observed (derivations.ts collectInvalidated). A reader here of
            // another system's derivation of this name does not watch it.
            if (watched.has(d.id_)) {
              changedKeys.add(DERIVATION_DEP_PREFIX + d.id_);
            }
            // A replaced root's readers are walked one by one after it, in
            // order (1.35's invalidateReplacedDefinition), by `keys`.
            for (let s = node === root ? null : node.subs; s; s = s.nextSub) {
              stack.push(s.target);
            }
            // As in 1.35, whoever asked whether it exists goes stale with it.
            for (let s = d.asked_?.subs; s; s = s.nextSub) {
              stack.push(s.target);
            }
          }
        }
      }
      // A watched derivation that stays stale is behind the frontier the
      // walk stops at, yet a body that named it hears every change to what
      // it reads, through any depth (1.35's closure). Only watched ones pay.
      if (watched.size) {
        for (const id of watched) {
          const d = derivations.get(id);
          if (d?.stale_) {
            const reads = closureOf(d);
            if (keys.some((key) => reads.has(factNodes.get(key as string)!))) {
              changedKeys.add(DERIVATION_DEP_PREFIX + id);
            }
          }
        }
      }
    } finally {
      release();
    }
  }

  /**
   * Whoever asked whether a stale derivation exists was computed without
   * computing it, so it sits live behind the frontier the walk stops at.
   * 1.35's drain walks past that frontier to it and everything it feeds
   * (derivations.ts collectInvalidated), without staling any of them: wake
   * their readers, mark nothing.
   */
  function tell(asked: ReactiveNode, told: Set<ReactiveNode>): void {
    const stack = [asked];
    while (stack.length) {
      for (let s = stack.pop()!.subs; s; s = s.nextSub) {
        const d = byNode.get(s.target);
        if (d && !told.has(s.target)) {
          told.add(s.target);
          changedKeys.add(DERIVATION_DEP_PREFIX + d.id_);
          stack.push(s.target);
          if (d.asked_) {
            stack.push(d.asked_);
          }
        }
      }
    }
  }

  /**
   * The fact nodes a watched derivation reads, directly or through other
   * derivations. Kept until any derivation computes (only a compute moves
   * an edge).
   */
  let closures = new Map<string, Set<ReactiveNode>>();
  function closureOf(d: Derivation): Set<ReactiveNode> {
    let reads = closures.get(d.id_);
    if (!reads) {
      closures.set(d.id_, (reads = new Set()));
      const seen = new Set<ReactiveNode>();
      const stack: ReactiveNode[] = [d.node_];
      while (stack.length) {
        for (let l = stack.pop()!.deps; l; l = l.nextDep) {
          const source = l.source;
          if (!seen.has(source)) {
            seen.add(source);
            byNode.has(source) ? stack.push(source) : reads.add(source);
          }
        }
      }
    }

    return reads;
  }
  function compute(d: Derivation): unknown {
    if (closures.size) {
      closures = new Map();
    }
    try {
      const before = crossed;
      const { value, deps } = withTracking(tracker, () =>
        deriveDefs[d.id_]!(facts, derive),
      );
      // It read another system's derivation: as in 1.35, whose dependency is
      // the name, it now also depends on this system's derivation of any name
      // it read there (derivations.ts:357), linked without running it.
      if (before !== crossed) {
        for (const key of deps) {
          const own =
            key[0] === DERIVATION_DEP_PREFIX && derivations.get(key.slice(1));
          // track_ is the graph's private link step (no run).
          own && (graph as unknown as Linker).track_(own.node_);
        }
      }
      d.live_ = true;
      d.stale_ = false;
      const old = d.deps_;
      d.deps_ = deps;
      // 1.35's updateDependencies: a new dependency set unlinks the old one
      // and links the new one, so this derivation's readers' lists end with
      // it, and the next write's walk meets it last.
      // 1.35 moves a derivation whose dependencies changed to the end of
      // what it reads, whatever changed them (modules.ts relink).
      context.relink_?.(d.node_, old, deps);
      if (wants("derivation.compute")) {
        emit("derivation.compute", {
          id: d.id_,
          value,
          // The last value computed, also after a throw (derivations.ts:524,
          // 574): the trace's old value (L9 seam).
          oldValue: d.value_,
          deps: Array.from(deps, describeDep),
        });
      }
      d.value_ = value;

      return value;
    } catch (error) {
      d.live_ = true;
      // 1.35 keeps a throwing derivation stale: the next read runs it again,
      // which is also all "retry" asks. Marked first: "throw" leaves here.
      d.node_.flags |= F.Dirty;
      context.reportError("derivation", d.id_, error);
      throw error;
    }
  }
  /**
   * 1.35 keeps a derivation's state for the life of the system: its value and
   * the facts it reads stay put until it computes again. The graph releases a
   * computed that loses its last reader (it goes dirty and drops its own
   * edges), which for a derivation is wrong twice over: the next read runs it
   * again for nothing, and a write to a fact it reads no longer reaches it, so
   * its subscribers are never told. A reader loses a derivation by reading
   * something else (a branch) or by throwing before it gets there.
   *
   * So every derivation keeps one reader that never runs: the edge a read
   * would leave, without the read. The edge is only on the derivation's
   * side: `keep` never runs, so nothing walks its own list, and a list there
   * would hold every derivation ever removed.
   */
  const keep = graph.computed(() => 0);
  /**
   * (bm), L10: a name asked about before it existed, and the node its asker
   * linked to; registering the name hands the node to it and wakes them.
   */
  const asking = new Map<string, ReactiveNode>();
  function define(id: string): Derivation {
    const d = {
      id_: id,
      stale_: true,
      live_: false,
      asked_: asking.get(id) ?? null,
      // MEMBER_DEP_PREFIX written out: importing it costs the floor bytes (a
      // test pins that the two agree).
      member_: `\u001E${id}`,
    } as Derivation;
    const node = (d.node_ = graph.computed(() => compute(d), {
      equals: false,
    }));
    const link = new Link(node, keep, null, node.subsTail);
    node.subsTail ? (node.subsTail.nextSub = link) : (node.subs = link);
    node.subsTail = link;
    derivations.set(id, d);
    byNode.set(node, d);

    return d;
  }
  for (const id of Object.keys(deriveDefs)) {
    define(id);
  }
  const miss = (id: string): undefined => {
    if (tracker.deps && tracker.deps !== tracker.effect_) {
      // A derivation computing links to the name's node; a constraint
      // depends on its membership key, as an effect's test does. Either is
      // noted as asking, which is what a registration wakes.
      const node = asking.get(id) ?? asking.set(id, graph.signal(0)).get(id)!;
      graph.active ? graph.read(node) : tracker.deps.add(`\u001E${id}`);
    }
  };
  /**
   * The derivation seam (L10). The registry has written `module.derive` and
   * hands each hook the compute, unwrapped.
   */
  const kinds: Record<string, DefHooks> = {
    derivation: {
      add_(id, fn) {
        deriveDefs[id] =
          typeof fn === "object" ? lazy(fn, "compute", id) : (fn as Fn);
        const d = define(id);
        // (bm): only a reader that asked about the name is owed anything; a
        // name nobody asked about changes nothing (1.35).
        if (asking.delete(id)) {
          changedKeys.add(d.member_);
          invalidate([d.asked_!]);
        }
      },
      // 1.35 keeps the node and what it read (derivations.ts:418–446): stale
      // with the new compute, and what reads it with it.
      replace_(id, fn) {
        // An assigned data form stays an object, and reading it throws
        // (1.35, U19): only creation and register unwrap one.
        deriveDefs[id] = (fn as any)?.compute ?? fn;
        // Announced again even when it was stale already (1.35).
        pending.add(id);
        const node = derivations.get(id)!.node_;
        invalidate([{ subs: { target: node } }, node], node);
      },
      remove_(id) {
        const d = derivations.get(id)!;
        derivations.delete(id);
        byNode.delete(d.node_);
        watched.delete(id);
        listeners.delete(id);
        pending.delete(id);
        delete deriveDefs[id];
        changedKeys.add(d.member_);
        d.asked_ && asking.set(id, d.asked_);
        invalidate([d.node_, d.asked_ ?? {}]);
        // What it read no longer reaches it.
        graph.dispose(d.node_);
      },
      call_(id) {
        const node = derivations.get(id)!.node_;
        node.flags |= F.Dirty;

        return graph.read(node);
      },
    },
  };
  function read(id: string): unknown {
    const d = derivations.get(id);
    if (!d) {
      throw new Error(`[Directive] Unknown derivation: ${id}`);
    }
    tracker.deps?.add(DERIVATION_DEP_PREFIX + id);
    // 1.35's observer read (derivations.ts:783–785): a constraint, an
    // effect or another system's derivation reading it here watches it.
    if (tracker.deps && !graph.active) {
      watched.add(id);
      crossed++;
    }
    if (d.node_.flags & F.Running) {
      // 1.35's text (derivations.ts:514–517), not the graph's.
      throw new Error(
        `[Directive] Circular dependency detected in derivation: ${id}`,
      );
    }

    return graph.read(d.node_);
  }
  const no = () => false;
  const derive = view(
    (id) => derivations.has(id),
    () => [...derivations.keys()],
    no,
    {
      ...LOCKED,
      set: no,
      deleteProperty: no,
      // A name that is not there is a miss ((bm), L10).
      get: (_, id) =>
        typeof id !== "string" || BLOCKED_PROPS.has(id)
          ? undefined
          : derivations.has(id)
            ? read(id)
            : miss(id),
      // As in 1.35, a membership test is a read that only follows its target:
      // the asker is tracked and goes stale with it, and the target is left
      // for whoever reads its value (a read would run it, and report its
      // throw, for a question about whether it exists).
      has: (_, id) => {
        // A symbol is in no Map of names: undefined, as for an unknown name.
        const d = derivations.get(id as string);
        // Quirk (c) and (w), effects only: an effect body's membership test
        // depends on membership, true or false, and watches nothing. A
        // derivation computed inside it has its own frame (and outside any
        // frame `deps` is null, never `effect_`), so it keeps 1.35's rule
        // below, as constraints do.
        if (typeof id === "string" && tracker.deps === tracker.effect_) {
          // A derivation's key is made once; an unknown name's (w) per test.
          tracker.deps.add(d ? d.member_ : `\u001E${id}`);

          return !!d;
        }
        if (!d) {
          typeof id === "string" && miss(id);

          return false;
        }
        tracker.deps?.add(DERIVATION_DEP_PREFIX + d.id_);
        graph.read((d.asked_ ??= graph.signal(0)));
        // A constraint or effect asking (a tracked frame outside the graph:
        // a derivation computes as a graph node, so `graph.active` is it)
        // watches the target, as 1.35's observer reader does (derivations.ts
        // :817–819): left stale, it still wakes the asker on every change
        // upstream. A derivation asking is an edge, not a watcher.
        if (tracker.deps && !graph.active) {
          watched.add(d.id_);
        }

        return true;
      },
      // As in 1.35, a derivation reads like a getter under reflection.
      getOwnPropertyDescriptor: (_, id) =>
        derivations.has(id as string)
          ? {
              configurable: true,
              enumerable: true,
              get: () => read(id as string),
            }
          : undefined,
    },
  );

  // --- errors ------------------------------------------------------------
  // Each error reaches onError, then onErrorRecovery with its strategy:
  // skip, unless an error boundary part decides. Dev warns once per source
  // when nothing handles it.
  // Development only, made at the first warning: a Set built here would
  // ship in production, where nothing reads it.
  let warned: Set<string> | undefined;
  function reportError(
    source: ErrorSource,
    sourceId: string,
    error: unknown,
    info?: unknown,
    satisfied = false,
  ): Strategy {
    const wrapped =
      error instanceof DirectiveError
        ? error
        : new DirectiveError(
            messageOf(error),
            source,
            sourceId,
            info,
            source !== "system",
          );
    if (wants("error")) {
      // The v1 record fields; the hook still gets only the error.
      emit("error", {
        error: wrapped,
        code: `E_${source.toUpperCase()}`,
        phase: source,
        nodeId: sourceId,
        cause: error,
      });
    }
    const warn = () => {
      if (isDevelopment) {
        const option =
          source === "derivation"
            ? "onDerivationError"
            : source === "constraint"
              ? "onConstraintError"
              : source === "resolver"
                ? "onResolverError"
                : null;
        const key = `${source}:${sourceId}`;
        if (option && !(warned ??= new Set()).has(key)) {
          warned.add(key);
          // As 1.35: the first 1000 sources are remembered, then the oldest goes.
          if (warned.size > 1000) {
            warned.delete(warned.values().next().value!);
          }
          const type = (
            info as { requirement?: { type?: unknown } } | undefined
          )?.requirement?.type;
          const consequence =
            source === "resolver" && typeof type === "string" && !satisfied
              ? ` Requirement "${type}" stays unmet.`
              : "";
          console.warn(
            `[Directive] ${source} "${sourceId}" threw: ${messageOf(error).replace(/[.!?]+\s*$/, "")}.${consequence} The default error strategy skips it silently. Configure errorBoundary.${option} (or errorBoundary.onError) to handle it; this warning shows once per source and only in development.`,
          );
        }
      }
    };
    const decide = context.decide_;
    let strategy: Strategy = "skip";
    if (decide) {
      strategy = decide(source, sourceId, error, wrapped, info, warn);
    } else {
      warn();
    }
    emit("error.recovery", { error: wrapped, strategy });
    if (strategy === "throw") {
      // 1.35 throws before the caller's next line, so no source hook runs.
      throw wrapped;
    }

    return strategy;
  }

  // --- facts ---------------------------------------------------------------
  const factNodes = new Map<string, ReactiveNode>();
  /**
   * Open batch holds, innermost last: whether each was released yet. As in
   * 1.35 (engine.ts:631–697), a plugin writing from `onFactsBatch` opens a
   * batch inside its parent's announcement window; with one flag the nested
   * batch took the parent's release, and every derivation notification was
   * held from then on.
   */
  const holds: boolean[] = [];
  /** Release the innermost hold, once (from `onBatch`). */
  const releaseHold = () => {
    const top = holds.length - 1;
    if (top >= 0 && !holds[top]) {
      holds[top] = true;
      release();
    }
  };
  /**
   * One write's key list, reused so a write allocates none. Safe to reuse:
   * each loop over it reads its one key first, and a nested write that
   * refills it (a listener's batch) is done before the loop looks for a next
   * key, of which there is none. Refilled before each use.
   */
  const one = [""];
  /** Changed keys feed the next reconcile pass. */
  const changed = (keys: readonly string[]) => {
    for (const key of keys) {
      changedKeys.add(key);
    }
    if (effectsOpen) {
      writtenByEffect = true;
    } else {
      writtenElsewhere = true;
    }
    scheduleReconcile();
  };
  const writers: Writers = { record: null };
  /** Where a write comes from: 1.35 files loaded facts as "hydrate". */
  let origin = "authored";
  const store = createFactsStore({
    schema,
    originOf: () => origin,
    graph,
    tracker,
    writers,
    nodes: factNodes,
    validator: isDevelopment
      ? (key, value) => features.validate?.(key, value)
      : undefined,
    onChange(key, value, prev, by) {
      holdDepth++;
      try {
        one[0] = key;
        invalidate(one);
        if (wants("fact.set")) {
          emit(
            "fact.set",
            by ? { key, value, prev, by } : { key, value, prev },
          );
        }
      } finally {
        release();
      }
      // 1.35 (engine.ts:976–986): a write outside an event handler asks for
      // a snapshot, unless a navigation is in flight.
      if (!noteWrite() && !dispatching) {
        snapAsked = true;
      }
      one[0] = key;
      changed(one);
    },
    onWrite(key) {
      one[0] = key;
      invalidate(one);
    },
    onBatchStart() {
      holdDepth++;
      holds.push(false);
    },
    onBatch(changes: FactChange[], by) {
      if (wants("fact.batch")) {
        emit("fact.batch", by ? { changes, by } : { changes });
      }
      // A batch with a navigation's write takes the L8 path (navBatch);
      // every other batch, and every batch without history, main's.
      if (backWrites) {
        navBatch(changes);

        return;
      }
      const keys = changes.map((c) => c.key);
      invalidate(keys);
      releaseHold();
      noteWrites(keys.length);
      changed(keys);
    },
    // Unwinds this batch's frame: the batch that wrote nothing (no
    // `onBatch`) and the one that threw still give their hold back.
    onBatchEnd() {
      if (holds.pop() === false) {
        release();
      }
    },
  });
  /** Counts a batch's `n` writes, all of one kind (noteWrite). */
  function noteWrites(n: number): void {
    if (navigating || navEffects) {
      navWrites += n;
    } else {
      plainWrites += n;
      if (!dispatching) {
        snapAsked = true;
      }
    }
  }
  /**
   * onBatch for a batch with a navigation's writes, decided per change (1.35
   * engine.ts:1018–1045): its own writes need no reconciling and wake
   * effects alone; a write a listener made meanwhile is the program's.
   */
  function navBatch(changes: FactChange[]): void {
    backWrites = 0;
    const keys: string[] = [];
    const back: string[] = [];
    for (const change of changes) {
      (change.origin === "restore" ? back : keys).push(change.key);
    }
    invalidate(keys);
    const kept = changedKeys;
    changedKeys = restored;
    try {
      invalidate(back);
    } finally {
      changedKeys = kept;
    }
    releaseHold();
    if (back.length) {
      for (const key of back) {
        restored.add(key);
      }
      scheduleReconcile();
    }
    if (keys.length) {
      noteWrites(keys.length);
      changed(keys);
    }
  }
  /** `fn`'s writes in one batch, filed as "hydrate" (SystemContext.load_). */
  const loadAs = (fn: () => void, as = "hydrate") =>
    store.batch(() => {
      origin = as;
      // L8: a navigation's writes move derivations for its effects alone,
      // so while it writes, the changed set is the restored one (onWrite
      // stays main's), and its batch takes navBatch.
      const kept = changedKeys;
      if (as === "restore") {
        changedKeys = restored;
        backWrites = 1;
      }
      try {
        fn();
      } finally {
        origin = "authored";
        changedKeys = kept;
      }
    });
  const facts = createFactsProxy(store, schema, tracker);

  // --- reconcile -------------------------------------------------------------
  function scheduleReconcile(): void {
    if (!running || initializing) {
      return;
    }
    if (!scheduled) {
      scheduled = true;
      notifySettle();
    } else if (inSettle || followUpQueued) {
      return;
    }
    if (inSettle && kernel.lane === "micro") {
      // As in 1.35, each follow-up pass runs on its own microtask rather
      // than in the running lane's next pass.
      followUpQueued = true;
      queueMicrotask(followUp);
    } else {
      // Asked again even when scheduled: a lane that failed to settle drops
      // its waiters, and this re-queues the pass, so the system stays live.
      kernel.request();
    }
  }
  const unexpected = (error: unknown) =>
    console.error("[Directive] Unexpected error in reconcile:", error);
  function followUp(): void {
    followUpQueued = false;
    if (!scheduled || kernel.disposed) {
      return;
    }
    kernel.request();
    try {
      kernel.flush(kernel.lane);
    } catch (error) {
      unexpected(error);
    }
  }
  // The reconcile pass runs in the kernel's settle on its own lane (`micro`
  // unless the kernel options say otherwise): one host callback per tick
  // for every system sharing the scheduler.
  kernel.onSettle((lane) => {
    if (!holdDepth) {
      notifyPending();
    }
    if (lane !== kernel.lane || !scheduled) {
      return;
    }
    scheduled = false;
    if (running && !initializing) {
      inSettle = true;
      try {
        reconcile().catch((error) => {
          if (isDevelopment) {
            unexpected(error);
          }
        });
      } finally {
        inSettle = false;
      }
    }
  });

  /**
   * L8 (1.35 engine.ts:1794–1806), asked once at a pass's start of the
   * writes it is about: one made only by a navigation takes no snapshot and
   * re-attaches no gated source (`follows`). Answers the navigation's
   * restored keys, or null; taken now, so a restore made while the pass
   * awaits lands in the next. Kept out of `reconcile`, so the pass's own
   * frame is main's.
   */
  function navOf(passKeys: Set<string>): Set<string> | null {
    follows = !plainWrites;
    navWrites = plainWrites = 0;
    if (!restored.size) {
      return null;
    }
    const nav = restored;
    restored = new Set();
    // With ordinary keys in the pass, the derivations the navigation moved
    // are changes for constraints too, as 1.35 drains them (engine.ts:1907–1911).
    if (passKeys.size) {
      for (const key of nav) {
        if (key.startsWith(DERIVATION_DEP_PREFIX)) {
          passKeys.add(key);
        }
      }
    }

    return nav;
  }

  /**
   * 1.35 (engine.ts:1840–1877), history on: one snapshot before the
   * effects, of the facts the pass starts from. A pass started only by an
   * effect's writes folds them into the last pass's snapshot (T3). Notes
   * in `snapping` whether it took or folded one. Not a local of
   * `reconcile`: one there costs a program without history about 250 B a
   * pass (V8, measured on frame-loop).
   */
  function snapOf(
    history: NonNullable<SystemContext["history_"]>,
    passKeys: Set<string>,
  ): void {
    snapping = false;
    if (passKeys.size) {
      if (!follows && (!history.events_ || snapAsked)) {
        if (!chain) {
          // Not the internal keys: a derivation's, or a membership one (L10).
          const keys = [...passKeys].filter((key) => !(key[0]! < " "));
          history.snap_(
            `facts-changed:${keys.slice(0, 5).join(",")}${keys.length > 5 ? `+${keys.length - 5}more` : ""}`,
          );
          snapping = true;
        } else if (snapped) {
          history.snap_();
          snapping = true;
        }
      }
      snapAsked = false;
    }
  }

  async function reconcile(): Promise<void> {
    if (reconciling) {
      return;
    }
    chain = writtenByEffect && !writtenElsewhere ? chain + 1 : 0;
    if (writtenElsewhere) {
      features.effects?.fresh_();
    }
    writtenByEffect = writtenElsewhere = false;
    if (chain > 100) {
      if (isDevelopment) {
        console.warn(
          `[Directive] Effects kept waking each other for 100 passes in a row, so the chain was stopped. An effect is dispatching an event (or writing through a captured system) that changes something an effect reads. Move that change into the event handler or resolver that causes it. Changed: ${[...changedKeys].slice(0, 5).join(", ")}`,
        );
      }
      // As in 1.35, drop what the chain carried: its derivation changes and
      // the keys its previous pass started with. A fact written for the first
      // time is someone else's write: it is kept, and its pass is not part of
      // a chain, so the chain does not start again.
      const kept: string[] = [];
      for (const key of changedKeys) {
        if (!key.startsWith(DERIVATION_DEP_PREFIX) && !chainKeys?.has(key)) {
          kept.push(key);
        }
      }
      changedKeys.clear();
      chain = 0;
      chainKeys = null;
      navWrites = plainWrites = 0;
      if (kept.length) {
        for (const key of kept) {
          changedKeys.add(key);
        }
        writtenElsewhere = true;
        scheduleReconcile();
      }
      notifySettle();

      return;
    }
    reconciling = true;
    again = false;
    notifySettle();
    const passKeys = changedKeys;
    changedKeys = new Set();
    chainKeys = chain ? passKeys : null;
    // Only a pass with a navigation's writes asks more (navOf).
    let nav: Set<string> | null = null;
    if (navWrites || restored.size) {
      nav = navOf(passKeys);
    } else {
      follows = false;
      plainWrites = 0;
    }
    const l2 = features.reconcile;
    l2?.begin_();
    try {
      // The history slot, read once per pass: empty unless history is on.
      if (context.history_) {
        snapOf(context.history_, passKeys);
      }
      if (wants("reconcile.start")) {
        emit("reconcile.start", { snapshot: facts.$snapshot() });
      }
      context.pass_?.();
      effectsOpen = true;
      navEffects = nav !== null;
      try {
        const done = features.effects?.runEffectsFast(passKeys, nav);
        if (done) {
          await done;
        }
      } finally {
        effectsOpen = navEffects = false;
      }
      // L5: the sources' gates, after the effects phase (engine.ts:1932–1951);
      // not in a pass a navigation made (L8): a replay attaches no transport.
      if (!follows) {
        features.sources?.gate_();
      }
      let result: (() => Record<string, unknown>) | undefined;
      if (l2) {
        // 1.35 awaits constraint evaluation only when it must; the diff,
        // the dispatch and the pass end then share one continuation.
        // After a navigation, 1.35 awaits the full evaluation, then the
        // pass's own keys only when it has some (engine.ts:1966–1990).
        const asked = l2.evaluate_(passKeys, nav);
        let current = asked instanceof Promise ? await asked : asked;
        if (nav) {
          const next = l2.rebase_(current, passKeys);
          current = next instanceof Promise ? await next : next;
        }
        result = l2.commit_(current, passKeys);
      } else if (nav) {
        // 1.35 awaits its (empty) full evaluation after a navigation.
        await 0;
      }
      // Only with plugins configured, as 1.35 (`ends_`).
      if (context.ends_ && wants("reconcile.end")) {
        emit("reconcile.end", {
          result: result?.() ?? {
            unmet: [],
            inflight: [],
            completed: [],
            canceled: [],
          },
        });
      }
      context.pass_?.(1);
      if (!ready) {
        ready = true;
        readyResolve?.();
        readyResolve = null;
      }
    } finally {
      reconciling = false;
      // As 1.35 (engine.ts:2216), at the pass's end, after a stop's reset.
      snapped = snapping;
      // L10: definitions asked for during the pass (1.35 engine.ts:2220).
      context.end_?.();
      // As 1.35 (engine.ts:2244-2250): every constraint and effect of this
      // pass has finished, so the watched set keeps only what one still
      // reads. A derivation asked about once stops costing every later
      // write a scan. Removal only; nothing to do when nothing is watched.
      if (watched.size) {
        const live = new Set<string>();
        features.reconcile?.observed_(live);
        features.effects?.observed_(live);
        for (const id of watched) {
          if (!live.has(DERIVATION_DEP_PREFIX + id)) {
            watched.delete(id);
          }
        }
      }
      if (
        changedKeys.size ||
        restored.size ||
        again ||
        features.effects?.reruns_()
      ) {
        scheduleReconcile();
      }
      notifySettle();
    }
  }

  // --- the system ----------------------------------------------------------
  const isSettled = () =>
    !scheduled && !reconciling && !features.reconcile?.busy_();
  /** A clock timer owned by this system; returns its canceller. */
  const after = (ms: number, fn: () => void) => {
    const id = clock.setTimeout(fn, ms, { owner: kernel.owner });

    return () => clock.clearTimeout(id);
  };
  // A stop in 1.35's two halves. `halt` ends the run (tick timer, running
  // flag, in-flight runs aborted); `stopped` runs the effect cleanups, onStop
  // and the stop event. stop() runs both at once; stopAsync() awaits between
  // them, so its cleanups run a microtask after the caller's next line.
  /** Ends the run; false when it was not running. */
  const untick = () => {
    if (tickTimer) {
      clock.clearTimeout(tickTimer);
      tickTimer = 0;
    }
  };
  const halt = (): boolean => {
    untick();
    if (!running) {
      return false;
    }
    running = context.seam_ = false;
    resetChain();
    features.errors?.stop_();
    features.reconcile?.stop_();

    return true;
  };
  const stopped = () => {
    // Sources detach before the effect cleanups (engine.ts:3473).
    features.sources?.stop_();
    features.effects?.cleanupAll();
    for (const hooks of hooks_) {
      hooks.onStop?.(system);
    }
    emit("system.stop", { system });
    // A settle() waiting on the runs just ended hears that they did.
    notifySettle();
  };
  /** 1.35's dispatchEventByName: false when no handler is registered. */
  const fire = (type: string, event: SystemEvent): boolean => {
    const handler = Object.hasOwn(eventDefs, type)
      ? eventDefs[type]
      : undefined;
    if (handler) {
      if (isDevelopment && navEffects) {
        const id = features.effects?.id_() ?? "(unknown effect)";
        if (!(warnedNav ??= new Set()).has(id)) {
          warnedNav.add(id);
          console.warn(
            `[Directive] effect "${id}" dispatched "${type}" while re-running after a history navigation. An effect that dispatches records acts rather than mirroring state, and a rewind should not repeat them. Set onNavigate: "skip" on it.`,
          );
        }
      }
      dispatching++;
      // Not while rewinding (1.35 engine.ts:2343–2352): a snapshot here
      // would cut off everything ahead of the point rewound to.
      if (
        !navigating &&
        !navEffects &&
        context.history_?.events_?.has(type) !== false
      ) {
        snapAsked = true;
      }
      try {
        store.batch(() => handler(facts, event));
      } finally {
        dispatching--;
      }

      return true;
    }
    if (isDevelopment) {
      console.warn(
        `[Directive] Unknown event type "${type}". No handler is registered for this event. Available events: ${Object.keys(eventDefs).join(", ") || "(none)"}`,
      );
    }

    return false;
  };
  /** 1.35's engine stopAsync: the sync half, one await, then the rest. */
  const stopEngineAsync = async () => {
    if (halt()) {
      // The source unsubscribes are awaited here (1.35's cleanupAllAsync).
      await features.sources?.stopAsync_();
      stopped();
    }
  };
  /** 1.35's engine destroyAsync: awaits its own stopAsync, then tears down. */
  const destroyEngineAsync = async () => {
    if (destroyed) {
      return;
    }
    await stopEngineAsync();
    system.destroy();
  };
  const system = {
    _mode: "single",
    facts,
    derive,
    // Locked like facts and derive (1.35 parity): no prototype-chain names,
    // no symbols, and no write, delete, redefine or re-parent.
    events: view(
      (name) => !BLOCKED_PROPS.has(name) && name in eventDefs,
      () => Object.keys(eventDefs),
      // As 1.35 (system.ts:1190): any name that is not blocked reads as a
      // dispatcher, and an unknown one's dispatch is the unknown-event
      // warning and nothing else. `then` reads as undefined, silently: the
      // view is not a thenable, so `await system.events` resolves to the
      // view. An event literally named "then" still dispatches through
      // system.dispatch({ type: "then" }).
      (name) =>
        typeof name !== "string" || BLOCKED_PROPS.has(name) || name === "then"
          ? undefined
          : (payload?: Record<string, unknown>) =>
              system.dispatch({ type: name, ...payload }),
      { ...LOCKED, set: no, deleteProperty: no },
    ),
    get isRunning() {
      return running;
    },
    get isSettled() {
      return isSettled();
    },
    get isInitialized() {
      return initialized;
    },
    get isReady() {
      return ready;
    },
    // The L9 slots, here so the system has 1.35's shape from L3 on: trace
    // reads null (no trace configured) and meta is the meta object.
    get trace() {
      return null;
    },
    meta: {},
    whenReady(): Promise<void> {
      return ready
        ? Promise.resolve()
        : running
          ? (readyPromise ??= new Promise<void>((resolve) => {
              readyResolve = resolve;
            }))
          : Promise.reject(
              new Error(
                "[Directive] whenReady() called before start(). Call system.start() first, then await system.whenReady().",
              ),
            );
    },
    async hydrate(loader: () => unknown) {
      if (running) {
        throw new Error(
          "[Directive] hydrate() must be called before start(). The system is already running.",
        );
      }
      const value = loader();
      if (isDevelopment) {
        // Counted down when the loader settles, before this function
        // resumes (its reaction is first), so initialize() sees it exactly.
        loading++;
        const done = () => {
          loading--;
        };
        Promise.resolve(value).then(done, done);
      }
      const result = await value;
      if (result && typeof result === "object") {
        hydrated = result as Record<string, unknown>;
      }
    },
    initialize() {
      if (initialized) {
        return;
      }
      if (isDevelopment && loading) {
        // (ah): 1.35 drops a loader still pending here, silently (H3).
        console.warn(
          "[Directive] initialize() ran while a hydrate() loader was still pending, so its facts will never be applied. Await hydrate() before initialize() or start().",
        );
      }
      initializing = true;
      // A namespaced system runs each module's init in its own batch (1.35).
      for (const init of (module as { inits_?: Fn[] }).inits_ ??
        (module.init ? [module.init] : [])) {
        store.batch(() => init(facts));
      }
      context.turn_?.();
      // 1.35 applies initialFacts, then hydrate's facts, after the inits
      // and before the first pass, in one batch.
      const initial = options.initialFacts as
        | Record<string, unknown>
        | undefined;
      if (initial || hydrated) {
        const set = (key: string, value: unknown) => {
          (facts as Record<string, unknown>)[key] = value;
        };
        loadAs(() => {
          if (initial) {
            load(initial, set);
          }
          if (hydrated) {
            load(hydrated, set, true);
            hydrated = null;
          }
        });
      }
      context.fill_?.();
      initializing = false;
      initialized = true;
      // 1.35 computes every derivation here, unguarded (engine.ts:3292–3297):
      // one that throws is reported through onError, then the throw leaves
      // initialize() and start(), and the derivations after it stay stale.
      for (const id of derivations.keys()) {
        read(id);
      }
    },
    start() {
      if (running) {
        return;
      }
      if (destroyed) {
        if (isDevelopment) {
          console.warn(
            "[Directive] system.start() called after destroy — ignored. Systems are not reusable; create a new one.",
          );
        }

        return;
      }
      system.initialize();
      running = true;
      resetChain();
      for (const hooks of hooks_) {
        hooks.onStart?.(system);
      }
      // Sources attach after onStart, before the start event (engine.ts:3361).
      context.seam_ = true;
      features.sources?.start_();
      features.reconcile?.start_();
      emit("system.start", { system });
      features.errors?.start_();
      scheduleReconcile();
      if (tickKey && tickMs) {
        // 1.35's setInterval: a repeating timer on the kernel clock, owned by
        // the system so destroy() clears it. Re-armed before the dispatch, so
        // a throwing tick handler does not end the interval.
        const arm = () => {
          tickTimer = clock.setTimeout(
            () => {
              arm();
              system.dispatch({ type: tickKey });
            },
            tickMs,
            { owner: kernel.owner, kind: "tick" },
          );
        };
        arm();
      }
    },
    stop() {
      if (halt()) {
        stopped();
      }
    },
    /**
     * 1.35's async stop (RFC 0009): the system wrapper awaits the engine's,
     * so it resolves two microtasks after the cleanups run.
     */
    async stopAsync() {
      await stopEngineAsync();
    },
    /**
     * 1.35's async destroy (RFC 0009): stopAsync, then the engine's async
     * destroy (which awaits its own no-op stopAsync before tearing down).
     */
    async destroyAsync() {
      await system.stopAsync();
      await destroyEngineAsync();
    },
    destroy() {
      if (destroyed) {
        return;
      }
      system.stop();
      destroyed = true;
      // As 1.35, whose microtask always clears the flag: the flush that
      // would have is dropped with the kernel, and nothing is left to do.
      scheduled = false;
      (store as unknown as { destroy(): void }).destroy();
      settleListeners.clear();
      emit("system.destroy", { system });
      const plugins = features.plugins;
      kernel.dispose();
      if (plugins) {
        tail = plugins;
      }
    },
    dispatch(event: SystemEvent) {
      if (!BLOCKED_PROPS.has(event.type)) {
        fire(event.type, event);
      }
    },
    batch(fn: () => void) {
      store.batch(fn);
    },
    read,
    subscribe(ids: string[], listener: () => void) {
      const derived: string[] = [];
      const keys: string[] = [];
      for (const id of ids) {
        if (derivations.has(id)) {
          derived.push(id);
        } else if (Object.hasOwn(schema, id)) {
          keys.push(id);
        } else if (isDevelopment) {
          warnUnknown("subscribe", id);
        }
      }
      const offDerived = listen(listeners, derived, listener);
      const offKeys = store.subscribe(keys, listener);

      return () => {
        offDerived();
        offKeys();
      };
    },
    watch(
      id: string,
      callback: (next: unknown, prev: unknown) => void,
      opts?: { equalityFn?: (a: unknown, b: unknown) => boolean },
    ) {
      const equal = opts?.equalityFn ?? Object.is;
      const isDerived = derivations.has(id);
      if (isDevelopment && !isDerived && !Object.hasOwn(schema, id)) {
        warnUnknown("watch", id);
      }
      const get = () => (isDerived ? read(id) : store.get(id));
      let prev = get();

      return system.subscribe([id], () => {
        const next = get();
        if (!equal(next, prev)) {
          const old = prev;
          prev = next;
          callback(next, old);
        }
      });
    },
    when(
      predicate: (facts: Record<string, unknown>) => boolean,
      opts?: { timeout?: number },
    ) {
      return new Promise<void>((resolve, reject) => {
        if (predicate(store.toObject())) {
          resolve();

          return;
        }
        let cancel: (() => void) | undefined;
        const off = store.subscribeAll(() => {
          if (predicate(store.toObject())) {
            off();
            cancel?.();
            resolve();
          }
        });
        const ms = opts?.timeout;
        if (ms! > 0) {
          cancel = after(ms!, () => {
            off();
            reject(new Error(`[Directive] when: timed out after ${ms}ms`));
          });
        }
      });
    },
    async settle(maxWait = 5000) {
      // 1.35 runs the batch queues first, and again at each settled change
      // while it waits.
      features.batch?.();
      await tick();
      if (isSettled()) {
        return;
      }

      return new Promise<void>((resolve, reject) => {
        let done = false;
        const finish = () => {
          done = true;
          cancel();
          off();
        };
        const cancel = after(maxWait, () => {
          // Read before finish(): its state is what timed out.
          const details: string[] = [];
          if (reconciling) {
            details.push("reconciliation in progress");
          }
          if (scheduled) {
            details.push("reconcile scheduled");
          }
          finish();
          reject(
            new Error(
              `[Directive] settle() timed out after ${maxWait}ms. ${(features.reconcile?.details_(details) ?? details).join("; ")}`,
            ),
          );
        });
        const off = system.onSettledChange(() => {
          features.batch?.();
          queueMicrotask(() => {
            if (!done && isSettled()) {
              finish();
              resolve();
            }
          });
        });
      });
    },
    getSnapshot() {
      return { facts: store.toObject(), version: 1 };
    },
    onSettledChange(listener: () => void) {
      settleListeners.add(listener);

      return () => {
        settleListeners.delete(listener);
      };
    },
  };
  const context: SystemContext = {
    load_: loadAs,
    wants_: wants,
    emit_: emit,
    nav_(fn) {
      navigating++;
      try {
        fn();
      } finally {
        navigating--;
      }
    },
    get init_() {
      return initializing;
    },
    kernel,
    module,
    system,
    facts: facts as Facts<Schema>,
    store,
    derived: derive,
    tracker,
    reportError,
    schedule() {
      again = kernel.lane !== "micro";
      scheduleReconcile();
    },
    settled: notifySettle,
    fire_: fire,
    get gone_() {
      return destroyed;
    },
    untick_: untick,
    down_: destroyEngineAsync,
    watch: (id) => watched.add(id),
    writers,
    factsFor: (writer, allow) =>
      createFactsProxy(store, schema, tracker, writer, allow) as Facts<Schema>,
    derivationDeps: (id) => derivations.get(id)?.deps_,
    counts_: () => [watched, changedKeys],
    kinds_: kinds,
    // L10b: a module's events, and a pass now (unregisterModule).
    events_: eventDefs,
    lazy_: lazy,
    reconcile_: reconcile,
    get inPass_() {
      return reconciling;
    },
  };
  for (const part of parts) {
    part(context);
  }
  // Not inside the plugins part: the parts after it (trace(), which follows
  // the plugins so onTraceComplete comes after the hook that settled the
  // run) would not yet be on the system the first onInit sees (B6-4).
  // biome-ignore lint/complexity/useOptionalChain: `a && a()` gzips 2 B smaller than `a?.()`, and the floor fixture has no headroom (size-budgets.next.json "floor").
  context.plugInit_ && context.plugInit_();
  // After the plugins' onInit has begun, as in 1.35 (engine.ts:4906–4909).
  for (const hooks of hooks_) {
    hooks.onInit?.(system);
  }
  if (isDevelopment) {
    // 1.35's never-started warning (system.ts:1040–1056), on the kernel
    // clock. Owned by the system, so destroy() clears it (candidate r,
    // approved; 1.35 warns even after destroy()).
    if (typeof process === "undefined" || process.env?.NODE_ENV !== "test") {
      clock.setTimeout(
        () => {
          if (!running && !initialized) {
            console.warn(
              "[Directive] System created but start() was never called. Constraints, resolvers, and effects will not run until you call system.start().",
            );
          }
        },
        0,
        { owner: kernel.owner, kind: "dev" },
      );
    }
  }

  return system as unknown as System<M>;
}
