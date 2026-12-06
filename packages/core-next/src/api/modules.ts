/**
 * The modules half of the L10 RFC (L10b), on every `createSystem` system:
 * `registerModule` and `unregisterModule`, the store's `registerKeys` and
 * `unregisterKeys`, and 1.35's updateDependencies (`relink`). It also puts
 * the six dynamic-definition members (`register`, `assign`, `unregister`,
 * `call`, `isDynamic`, `listDynamic`) on `system.constraints`, `resolvers`,
 * `effects` and `derive`: the registry behind them comes with `dynamic()`
 * from "@directive-run/core/dynamic" (B6-8, RFC row F9; dynamic.ts), and
 * without it each throws featureMissing("dynamic") on use. RFC row F9 lists
 * only those six names, so the two module members stay built in.
 */

import isDevelopment from "#is-development";
import { type SystemContext, type SystemPart, validateKeys } from "./core.js";
import { BLOCKED_PROPS } from "./facts.js";
import { batchDefs, predicateDefs, sourceDefs } from "./feature.js";
import { featureMissing } from "./missing.js";
import { SEPARATOR } from "./namespaced.js";
import { HOOKS } from "./plugins.js";

type Fn = (...args: any[]) => any;

/** 1.35's type names, each with its module map (and `system` member). */
export const MAPS: Record<string, string> = {
  constraint: "constraints",
  resolver: "resolvers",
  derivation: "derive",
  effect: "effects",
};
/** 1.35's derive members (RESERVED_DERIVE_NAMES): the six dynamic members. */
export const NAMES = [
  "register",
  "assign",
  "unregister",
  "call",
  "isDynamic",
  "listDynamic",
];

/** A derivation's compute: the function, or the object form's (K1, (bl)). */
export const computeOf = (def: any): unknown => {
  const fn = typeof def === "function" ? def : def?.compute;
  if (
    typeof def === "object" &&
    fn !== undefined &&
    typeof fn !== "function" &&
    (typeof fn !== "object" || fn === null)
  ) {
    // 1.35 sends it to the data-form compiler, whose text this is (U11).
    throw new Error(
      `[Directive] memoizePredicate: predicate must be a plain object or array; got ${typeof fn}`,
    );
  }

  // L11: a data form goes to the core as its definition (the seam).
  return typeof fn === "object" ? def : fn;
};

/** A change to a destroyed system is refused, with 1.35's text for each. */
export const alive = (
  ctx: SystemContext,
  op: string,
  type: string,
  id: string,
) => {
  if (ctx.gone_) {
    throw new Error(
      `[Directive] Cannot ${op} ${type} "${id}" on a destroyed system.`,
    );
  }
};
/**
 * The plugins' and observers' event, built only when one listens. Its plugin
 * hook is added at the first (plugins.ts HOOKS): `module.registered` is
 * `onModuleRegistered`, with the record's fields in order as its arguments.
 */
export const emitter =
  (ctx: SystemContext) => (at: string, data: Record<string, unknown>) => {
    HOOKS[at] ??= [
      `on${at.replace(/(?:^|\.)(.)/g, (_, c: string) => c.toUpperCase())}`,
      ...Object.keys(data),
    ];
    ctx.wants_(at) && ctx.emit_(at, data);
  };

/**
 * 1.35's updateDependencies: a derivation whose dependency set changed
 * unlinks the old set and links the new one, so it ends each list of what
 * it reads, and the next write's walk meets it last. A replaced definition
 * (L10) changes the set, and so does any compute whose reads depend on the
 * facts: `$all` stops at its first false clause, `&&` skips its right side
 * (L11). Installed with the part, so every createSystem system has it; the
 * bare createSystemCore (no 1.35 counterpart) goes without.
 */
/** Whether `deps` holds a key `old` lacks (sizes already equal); no allocation per compute. */
const changed = (old: Set<string>, deps: Set<string>) => {
  for (const k of deps) {
    if (!old.has(k)) {
      return true;
    }
  }

  return false;
};
const relink = (node: any, old: Set<string> | undefined, deps: Set<string>) => {
  if (old?.size !== deps.size || changed(old!, deps)) {
    const end = node.cursor;
    for (let l = end && node.deps; l; l = l === end ? null : l.nextDep) {
      const source = l.source;
      const last = source.subsTail;
      const { prevSub, nextSub } = l;
      if (nextSub) {
        prevSub ? (prevSub.nextSub = nextSub) : (source.subs = nextSub);
        nextSub.prevSub = prevSub;
        l.prevSub = last;
        l.nextSub = null;
        last.nextSub = source.subsTail = l;
      }
    }
  }
};

/** The registry's members, by type (dynamic.ts). */
export type Kinds = Record<string, Record<string, unknown>>;
/** On each kind's object (`system.constraints`, ...): its type and its system's registry. */
const OWNER = Symbol();
/**
 * The six members, one getter each for every system: the registry is built
 * at the first read of one, so a system that never touches them builds none
 * (about 3.8 KB a system, measured on startup-10-modules). Enumerable with
 * `dynamic()`, as 1.35's; without it each throws featureMissing("dynamic")
 * and is not enumerable, so a spread copy (`{ ...system.constraints }`) does
 * not call it (as B6-4's getters).
 */
const members = [false, true].map((enumerable) =>
  Object.fromEntries(
    NAMES.map((name) => [
      name,
      {
        enumerable,
        get(this: { [OWNER]: [string, () => Kinds] }) {
          const [type, build] = this[OWNER];

          return build()[type]![name];
        },
      },
    ]),
  ),
);
/** The registry of a system built without `dynamic()`: there is none. */
const missing = (): Kinds => featureMissing("dynamic");

/**
 * After the dynamic slot, which sets `dyn_` when `dynamic()` is configured
 * (system.ts).
 */
export const withModules: SystemPart = (ctx) => {
  ctx.relink_ = relink;
  const system = ctx.system as Record<string, any>;
  const build = ctx.dyn_ ?? missing;
  for (const type of Object.keys(MAPS)) {
    if (type !== "derivation") {
      const target = (system[MAPS[type]!] ??= {});
      target[OWNER] = [type, build];
      Object.defineProperties(target, members[+!!ctx.dyn_]!);
    }
  }
  // L10b: the store's registerKeys and unregisterKeys (1.35 core/facts.ts:
  // 645–728). The schema is the store's; a key taken away drops its writes
  // (M7), through a `set` wrapped at the first unregister.
  const store = ctx.store as any;
  const schema = (ctx.module.schema as any).facts as Record<string, unknown>;
  let gone: Set<string> | undefined;
  store.registerKeys = (more: Record<string, unknown>) => {
    const added: [string, unknown][] = [];
    for (const key of Object.keys(more)) {
      if (BLOCKED_PROPS.has(key)) {
        continue;
      }
      if (Object.hasOwn(schema, key) && schema[key] !== more[key]) {
        throw new Error(
          `[Directive] Cannot re-declare fact "${key}". A fact's type and its tags are fixed once registered — replacing the declaration would silently change what gets redacted.`,
        );
      }
      schema[key] = more[key];
      gone?.delete(key);
      added.push([key, more[key]]);
    }
    if (added[0]) {
      ctx.keys_?.(added);
      ctx.metaChanged_?.();
    }
  };
  store.unregisterKeys = (keys: readonly string[]) => {
    if (!gone) {
      const set = store.set;
      const out = (gone = new Set());
      store.set = (key: string, ...rest: unknown[]) =>
        out.has(key) || set(key, ...rest);
      // restore()'s (ag) check skips these keys (restore.ts).
      if (isDevelopment) {
        store.gone_ = out;
      }
    }
    store.batch(() => {
      for (const key of keys) {
        store.delete(key);
        delete schema[key];
        gone!.add(key);
      }
    });
  };
  // L10b: registerModule and unregisterModule, built at the first call; a
  // namespaced system's take a namespace (namespaced.ts hands its pieces in).
  let calls: Fn[] | undefined;
  const engine = [0, 1].map(
    (i) => (target: any) => (calls ??= modules(ctx))[i]!(target),
  );
  const ns = (ctx.module as Record<string, any>).ns_;
  [system.registerModule, system.unregisterModule] = ns
    ? namespaced(ns, engine)
    : engine;
  // The six members come first, as 1.35's derive accessor
  // (engine-accessors.ts:46–55); everything else is the core's view.
  system.derive = new Proxy(system.derive, {
    get: (target, id) =>
      Object.hasOwn(members[0]!, id)
        ? build().derivation![id as string]
        : target[id],
  });
};

/**
 * L10b: 1.35's namespaced registerModule and unregisterModule (system.ts:
 * 786–899), over the engine's: namespaced.ts's flattenModule, its modules,
 * its keep, and the two maps keep writes.
 */
const namespaced = (
  [flatten, mods, keep, keys, flats]: [
    (ns: string, mod: unknown, live: 1) => Record<string, any>,
    Record<string, unknown>,
    (ns: string, flat: Record<string, any>) => void,
    Map<string, unknown>,
    Map<string, Record<string, any>>,
  ],
  engine: Fn[],
): Fn[] => {
  const drop = (ns: string) => {
    delete mods[ns];
    keys.delete(ns);
    flats.delete(ns);
  };

  return [
    (ns: string, mod: Record<string, any>) => {
      const fail = (text: string) => {
        throw new Error(`[Directive] ${text}`);
      };
      Object.hasOwn(mods, ns) &&
        fail(
          `Module namespace "${ns}" already exists. Cannot register a duplicate namespace.`,
        );
      ns.includes(SEPARATOR) &&
        fail(
          `Module name "${ns}" contains the reserved separator "${SEPARATOR}".`,
        );
      BLOCKED_PROPS.has(ns) &&
        fail(`Module name "${ns}" is a blocked property.`);
      for (const key of Object.keys(mod.schema.facts)) {
        key.includes(SEPARATOR) &&
          fail(
            `Schema key "${key}" in module "${ns}" contains the reserved separator "${SEPARATOR}".`,
          );
      }
      const flat = flatten(ns, mod, 1);
      mods[ns] = mod;
      keep(ns, flat);
      try {
        engine[0]!(flat);
      } catch (error) {
        drop(ns);
        throw error;
      }
    },
    async (ns: string) => {
      const flat = flats.get(ns);
      if (!flat) {
        throw new Error(
          `[Directive] Cannot unregister module "${ns}": no such module namespace.`,
        );
      }
      await engine[1]!(flat);
      drop(ns);
    },
  ];
};

/** Each kind's type, its module map, and whether 1.35 tears it down first. */
const ORDER: [string, string][] = [
  ["constraint", "constraints"],
  ["effect", "effects"],
  ["derivation", "derive"],
];

/**
 * L10b: 1.35's engine registerModule and unregisterModule (engine.ts:4411–
 * 4876), the RFC's M1 to M7, over the same hooks as the registry. A module
 * is a module definition's shape; the namespaced layer hands in its
 * flattened one (namespaced.ts flattenModule).
 */
const modules = (ctx: SystemContext): Fn[] => {
  const system = ctx.system as Record<string, any>;
  const m = ctx.module as Record<string, any>;
  const schema = m.schema.facts as Record<string, unknown>;
  const store = ctx.store as any;
  // The module list the meta part shares, when the system has it (B6-2).
  const list = (m.modules_ ??= [m]) as Record<string, any>[];
  const going = new Map<object, Promise<void>>();
  const emit = emitter(ctx);
  const keys = (map?: object) => Object.keys(map ?? {});
  const freeze = (map?: Record<string, any>) => {
    for (const def of Object.values(map ?? {})) {
      def?.meta && ctx.freeze_ && (def.meta = ctx.freeze_(def.meta));
    }
  };
  const busy = (op: string, id: string) => {
    if (ctx.inPass_) {
      throw new Error(
        `[Directive] Cannot ${op} module "${id}" during reconciliation. Wait for the current reconciliation cycle to complete.`,
      );
    }
  };
  const register = (mod: Record<string, any>) => {
    const id = mod.id;
    busy("register", id);
    alive(ctx, "register", "module", id);
    const facts = mod.schema?.facts ?? {};
    // M1, 1.35's validateKeys (engine.ts:4449–4466), with its shorter text.
    validateKeys(id, mod, facts, 1, "");
    // F13, before anything is registered or installed: its data forms need
    // predicates() (B6-7).
    predicateDefs(ctx, mod);
    // F12, before anything is registered: its batched resolvers need batch().
    batchDefs(ctx, mod.resolvers);
    // F11, likewise: its sources need source(); the first one installs the
    // sources part on a system built without it (B6-6).
    sourceDefs(ctx, mod.sources, id);
    for (const key of Object.keys(facts)) {
      if (Object.hasOwn(schema, key)) {
        throw new Error(
          `[Directive] Schema collision: Fact "${key}" already exists. Cannot register module "${id}".`,
        );
      }
    }
    if (isDevelopment) {
      for (const key of Object.keys(mod.derive ?? {})) {
        Object.hasOwn(schema, key) &&
          console.warn(
            `[Directive] "${key}" exists as both a fact and a derivation after registering module "${id}".`,
          );
      }
    }
    // 1.35's snapshotEventNames: a module that lists its own starts a list.
    const snap = ctx.history_;
    const listed = mod.history?.snapshotEvents;
    if (snap && (listed || snap.events_)) {
      snap.events_ ??= new Set(keys(m.events));
      for (const name of listed ?? keys(mod.events)) {
        snap.events_.add(name);
      }
    }
    // The schema and its tags at once, before a source can publish (M3).
    store.registerKeys(facts);
    const add = (type: string, map: string) => {
      for (const key of keys(mod[map])) {
        const had = key in m[map];
        const def = (m[map][key] = mod[map][key]);
        const hooks = ctx.kinds_[type]!;
        const arg = type === "derivation" ? computeOf(def) : def;
        had && hooks.replace_ ? hooks.replace_(key, arg) : hooks.add_(key, arg);
      }
    };
    for (const key of keys(mod.events)) {
      const def = (m.events[key] = mod.events[key]);
      ctx.events_[key] =
        def?.handler ?? (def?.patch ? ctx.lazy_(def, "handler", key) : def);
    }
    freeze(mod.derive);
    // M2: a derivation that exists is replaced, with no word.
    add("derivation", "derive");
    freeze(mod.effects);
    add("effect", "effects");
    const sources = Object.entries(mod.sources ?? {}) as [string, any][];
    for (const [key, def] of sources) {
      m.sources[key] = def;
      emit("definition.register", {
        type: "source",
        id: key,
        def: {
          moduleId: id,
          ...(def.meta !== undefined && { meta: def.meta }),
        },
      });
    }
    sources[0] && (ctx.kernel.features as any).sources.add_(sources);
    freeze(mod.constraints);
    freeze(mod.resolvers);
    for (const key of keys(mod.resolvers)) {
      m.owners_ && (m.owners_[key] = mod);
    }
    if (ctx.kinds_.constraint) {
      add("constraint", "constraints");
      add("resolver", "resolvers");
    } else if (keys(mod.constraints)[0] || keys(mod.resolvers)[0]) {
      // The reconcile part is built from the maps (dynamic.ts's l2_).
      Object.assign(m.constraints, mod.constraints);
      Object.assign(m.resolvers, mod.resolvers);
      ctx.l2_!();
    }
    mod.meta && ctx.freeze_ && (mod.meta = ctx.freeze_(mod.meta));
    list.push(mod);
    mod.hooks && m.hooks_.push(mod.hooks);
    ctx.metaChanged_?.();
    mod.init && ctx.store.batch(() => mod.init(ctx.facts));
    emit("module.registered", { id });
    mod.hooks?.onInit?.(system);
    if (system.isRunning) {
      mod.hooks?.onStart?.(system);
      ctx.schedule();
    }
  };
  /** 1.35's drainResolvers: bounded, as a resolver may ignore its signal. */
  const drain = async (waits: unknown[], ids: string[]) => {
    if (!waits[0]) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(waits.map((p: any) => p?.catch(() => {}))),
      new Promise<void>((done) => {
        timer = setTimeout(
          isDevelopment
            ? () => {
                console.warn(
                  `[Directive] Timed out after 10000ms waiting for resolvers to finish: ${ids.join(", ")}. They were detached and aborted; one of them is not observing its abort signal.`,
                );
                done();
              }
            : done,
          1e4,
        );
      }),
    ]);
    clearTimeout(timer);
  };
  /** 1.35's unregisterModuleInner: the reverse of registration (M6). */
  const teardown = async (mod: Record<string, any>) => {
    const id = mod.id;
    const gone = (type: string, key: string) =>
      emit("definition.unregister", { type, id: key });
    const sources = keys(mod.sources);
    if (sources[0]) {
      (ctx.kernel.features as any).sources.remove_(sources);
      for (const key of sources) {
        delete m.sources[key];
        gone("source", key);
      }
    }
    const resolvers = keys(mod.resolvers);
    const hooks = ctx.kinds_.resolver;
    const waits = hooks?.waits_?.(resolvers) ?? [];
    for (const key of resolvers) {
      const def = m.resolvers[key];
      delete m.resolvers[key];
      delete m.owners_?.[key];
      // A key function another resolver declares for the type stays.
      // Only a keyed definition's key function can go (reconcile's remove_
      // reads nothing else), so only then is another one looked for (B5).
      const kept =
        !def?.key ||
        Object.values(m.resolvers).some(
          (other: any) => other?.key && other.requirement === def.requirement,
        );
      hooks?.remove_(key, kept ? undefined : def);
      gone("resolver", key);
    }
    // 1.35 awaits its drain whenever the module had a resolver.
    resolvers[0] && (await drain(waits, resolvers));
    for (const [type, map] of ORDER) {
      for (const key of keys(mod[map])) {
        const def = m[map][key];
        delete m[map][key];
        ctx.kinds_[type]?.remove_(key, def);
        gone(type, key);
      }
    }
    for (const name of keys(mod.events)) {
      delete m.events[name];
      delete ctx.events_[name];
      ctx.history_?.events_?.delete(name);
    }
    const facts = keys(mod.schema?.facts);
    store.unregisterKeys(facts);
    // Row (cd): its resolvers' late writes never reach a replacement.
    hooks?.retire_?.(resolvers, new Set(facts), id);
    ctx.keys_?.(facts.map((key) => [key]));
    list.splice(list.indexOf(mod), 1);
    const at = m.hooks_.indexOf(mod.hooks);
    at < 0 || m.hooks_.splice(at, 1);
    ctx.metaChanged_?.();
    try {
      mod.hooks?.onStop?.(system);
    } catch (raw) {
      console.error(
        `[Directive] Module "${id}" hooks.onStop threw during unregister:`,
        raw instanceof Error ? raw : new Error(String(raw)),
      );
    }
    gone("module", id);
    emit("module.unregistered", { id });
    // 1.35 runs a pass now when running, and awaits it (engine.ts:4870);
    // one a write asked for still follows.
    system.isRunning && (await ctx.reconcile_());
  };
  /**
   * M5: by id or by the module itself; a second call joins the first. Only
   * the namespaced layer's own flattened module matches as an object: 1.35's
   * single-module wrapper registers a copy (system.ts:1338–1352), so the
   * caller's object is never in the engine's list (engine.ts:4686–4694).
   */
  const unregister = async (target: any) => {
    const label =
      typeof target === "string" ? target : (target?.id ?? "<module>");
    alive(ctx, "unregister", "module", label);
    busy("unregister", label);
    const found = list.find((mod) =>
      typeof target === "string"
        ? mod.id === target
        : m.owners_ && mod === target,
    );
    if (!found) {
      throw new Error(
        `[Directive] Cannot unregister module "${label}": no such module is registered.`,
      );
    }
    const prior = going.get(found);
    if (prior) {
      return void (await prior);
    }
    const run = teardown(found);
    going.set(found, run);
    try {
      await run;
    } finally {
      going.delete(found);
    }
  };

  return [register, unregister];
};
