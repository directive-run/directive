/**
 * Dynamic definitions, the per-definition half (L10a; the L10 RFC's D1 to
 * D10 and K1 to K6): `register`, `assign`, `unregister`, `call`,
 * `isDynamic` and `listDynamic` on `system.constraints`, `resolvers`,
 * `effects` and `derive`, as 1.35's definitions registry
 * (core/engine-definitions.ts) gives them. B6-8 (RFC row F9): a feature,
 * `dynamic: dynamic()` from "@directive-run/core/dynamic"; modules.ts puts
 * the six members on every system and, without it, makes each throw
 * featureMissing("dynamic").
 *
 * One registry for the four kinds. It checks the id, refuses a duplicate or
 * a missing one, writes the module's map (which `meta` and the parts read
 * live), then calls the kind's hooks on `context.kinds_`: the core's
 * derivation seam, the effects part's and the reconcile part's. A change
 * asked for during a pass is queued and applied where the pass ends (D5).
 * Each applied change tells the plugins and `meta.subscribe` (D6).
 *
 * Two owner rows, taken on the instruction "I approve you for to do
 * everything" (2026-11-15): (bl) `derive.assign` with `{ compute, meta }`
 * unwraps the object as `register` does, where 1.35 leaves every read
 * throwing; (bm) is the core's (a reader that asked about a name before it
 * existed hears it arrive).
 */

import isDevelopment from "#is-development";
import type { DefinitionMeta } from "../types/meta.js";
import type { SystemContext } from "./core.js";
import { BLOCKED_PROPS, MEMBER_DEP_PREFIX } from "./facts.js";
import { FEATURE, type Feature, batchDefs, predicateDefs } from "./feature.js";
import { observedOf } from "./inspect.js";
import {
  type Kinds,
  MAPS,
  NAMES,
  alive,
  computeOf,
  emitter,
} from "./modules.js";

/** 1.35's MAX_DEFERRED_REGISTRATIONS (engine.ts:1644). */
const MAX = 100;
/** Object-form derivations given to `assign`: 1.35 keeps those as given. */
const ASSIGNED = new WeakSet<object>();
const registry = (ctx: SystemContext): Kinds => {
  const m = ctx.module as Record<string, any>;
  const dynamic: Record<string, Set<string>> = {};
  const queue: [string, string, string, any][] = [];
  const kinds: Kinds = {};
  const emit = emitter(ctx);
  const check = (op: string, type: string, id: string) => {
    alive(ctx, op, type, id);
    if (typeof id !== "string" || !id) {
      throw new Error(
        `[Directive] Definition ID must be a non-empty string. Received: ${String(id)}`,
      );
    }
    if (BLOCKED_PROPS.has(id)) {
      throw new Error(
        `[Directive] Security: Definition ID "${id}" is a blocked property.`,
      );
    }
    if (id.includes("::")) {
      throw new Error(
        `[Directive] Definition ID "${id}" cannot contain "::". This separator is reserved for namespacing.`,
      );
    }
  };
  /** 1.35's applyRegister, applyAssign and applyUnregister, as one. */
  const apply = (op: string, type: string, id: string, def?: any) => {
    const map = m[MAPS[type]!];
    const ids = dynamic[type]!;
    const hooks = ctx.kinds_[type];
    const written = ctx.counts_()[1] as Set<string>;
    const n = written.size;
    let owed: unknown;
    if (op === "unregister") {
      // D3: a static or unknown id is no error.
      if (!ids.has(id)) {
        if (isDevelopment) {
          console.warn(
            `[Directive] Cannot unregister static ${type} "${id}". Only dynamically registered ${type}s can be removed.`,
          );
        }

        return;
      }
      const old = map[id];
      delete map[id];
      ids.delete(id);
      hooks!.remove_(id, old);
      owed = owe(op, type, id, written, n);
      emit("definition.unregister", { type, id });
    } else {
      if (type === "derivation" && NAMES.includes(id)) {
        throw new Error(
          `[Directive] Derivation ID "${id}" conflicts with a reserved derive method name.`,
        );
      }
      // D2: 1.35's `in` is on a map without a prototype, so own keys only.
      if (Object.hasOwn(map, id) === (op === "register")) {
        throw new Error(
          `[Directive] ${type[0]!.toUpperCase() + type.slice(1)} "${id}" ${op === "register" ? "already exists. Use assign() to override." : "does not exist. Use register() to create it."}`,
        );
      }
      const arg = type === "derivation" ? computeOf(def) : def;
      // D10.
      if (def?.meta && ctx.freeze_) {
        def.meta = ctx.freeze_(def.meta as DefinitionMeta);
      }
      // 1.35 hands a derivation's hook its compute, unwrapped at creation
      // and register (a data form compiled to its function, derivations.ts:
      // 247–288), but an assigned one as given (its merged map's entry).
      let original = map[id];
      if (type === "derivation" && !ASSIGNED.has(original)) {
        original = computeOf(original);
        typeof original === "object" &&
          (original = ctx.lazy_(original, "compute", id));
      }
      map[id] = def;
      if (op === "register") {
        // The reconcile part is built at the first constraint or resolver
        // of a system that had none, from the map just written.
        hooks ? hooks.add_(id, arg) : ctx.l2_!();
        owed = owe(op, type, id, written, n);
        ids.add(id);
        emit("definition.register", { type, id, def });
        // K6: an effect's declared name that is now a derivation links to it.
        if (type === "derivation") {
          (ctx.kernel.features as any).effects?.link_(id);
        }
      } else {
        type === "derivation" && def?.compute && ASSIGNED.add(def);
        hooks!.replace_(id, arg);
        owed = owe(op, type, id, written, n);
        emit("definition.assign", { type, id, def, original });
      }
    }
    ctx.metaChanged_?.();
    if (owed) {
      ctx.schedule();
    }
  };
  /**
   * D7, 1.35's scheduleIfWorkOwed: a constraint or resolver change asks for
   * a pass, an effect's never. A derivation's asks only when it left an
   * announcement owed: an assign, or an unregister that staled a reader,
   * while something is watched (pendingInvalidationCount); a register only
   * for who asked about the name before it existed, row (bm): a constraint,
   * or a derivation while something is watched, as 1.35's gate (a reader
   * outside the graph sees the name at its next read). Owed nothing,
   * the keys the change wrote go (1.35 drops its roots), so no later pass
   * carries them; an effect that tested the name keeps its membership key,
   * quirk (c) and (w).
   */
  const owe = (
    op: string,
    type: string,
    id: string,
    written: Set<string>,
    n: number,
  ) => {
    let owed: unknown = type === "constraint" || type === "resolver";
    if (type === "derivation") {
      const member = MEMBER_DEP_PREFIX + id;
      const fresh = [...written].slice(n);
      owed =
        (observedOf(ctx).size &&
          (op === "assign" || fresh.some((key) => key !== member))) ||
        (op === "register" && ctx.kinds_.constraint?.reads_?.(member));
      if (!owed) {
        for (const key of fresh) {
          key[0]! < " " && written.delete(key);
        }
        op !== "assign" &&
          (ctx.kernel.features as any).effects?.reads_(member) &&
          written.add(member);
      }
    }

    return owed;
  };
  const flush = () => {
    ctx.end_ = undefined;
    for (const [op, type, id, def] of queue.splice(0)) {
      try {
        // 1.35's destroy empties its queue (engine-definitions.ts:633).
        ctx.gone_ || apply(op, type, id, def);
      } catch (error) {
        if (isDevelopment) {
          console.error(
            `[Directive] Error in deferred ${op} for ${type} "${id}":`,
            error,
          );
        }
      }
    }
  };
  const guarded = (op: string, type: string) => (id: string, def?: unknown) => {
    // 1.35 (engine.ts:2659–2665) drops a resolver's key function before its
    // registry checks the unregister, so one it refuses (a static or a
    // namespaced id, a destroyed system) or defers has dropped it already.
    op === "unregister" &&
      type === "resolver" &&
      ctx.kinds_.resolver?.unkey_!(m.resolvers?.[id]);
    check(op, type, id);
    // F12: a batched resolver registered or assigned later needs batch() as
    // one in createSystem's options does (B6-5), checked at the call even
    // when the change is deferred.
    op !== "unregister" && type === "resolver" && batchDefs(ctx, { [id]: def });
    // F13: a data form registered or assigned later needs predicates() (B6-7).
    op !== "unregister" &&
      predicateDefs(ctx, {
        id: m.id,
        [MAPS[type]!]: { [id]: def },
      });
    if (!ctx.inPass_) {
      return apply(op, type, id, def);
    }
    // D5: applied where the pass ends.
    if (queue.length >= MAX) {
      throw new Error(
        `[Directive] Too many deferred registrations (max ${MAX}). Avoid calling register/assign/unregister in resolver or effect callbacks during reconciliation.`,
      );
    }
    queue.push([op, type, id, def]);
    ctx.end_ = flush;
  };
  /** D8: a derivation answers now; the others answer a promise. */
  const call = (type: string) => (id: string, props?: unknown) => {
    check("call", type, id);
    emit("definition.call", { type, id, props });
    const map = m[MAPS[type]!];
    const def = Object.hasOwn(map, id) && map[id];
    if (!def) {
      const error = new Error(
        `[Directive] Cannot call ${type} "${id}" — it does not exist.`,
      );
      if (type === "derivation") {
        throw error;
      }

      return Promise.reject(error);
    }

    return type === "resolver"
      ? resolve(def, props)
      : ctx.kinds_[type]!.call_!(id, props);
  };
  /** 1.35's resolversManager.callOne: the resolve, now, in a batch. */
  const resolve = async (def: any, req: unknown) => {
    let done: unknown;
    ctx.store.batch(() => {
      done = def.resolve?.(req, {
        facts: ctx.facts,
        signal: new AbortController().signal,
      });
    });
    await done;
  };
  for (const type of Object.keys(MAPS)) {
    const ids = (dynamic[type] = new Set());
    kinds[type] = {
      register: guarded("register", type),
      assign: guarded("assign", type),
      unregister: guarded("unregister", type),
      call: call(type),
      // D9: only what `register` added, and nothing once destroyed: 1.35's
      // destroy clears its four sets (engine-definitions.ts:634-637).
      isDynamic: (id: string) => !ctx.gone_ && ids.has(id),
      listDynamic: () => (ctx.gone_ ? [] : [...ids]),
    };
  }

  return kinds;
};

/** The `dynamic` feature's value (F9). */
export type DynamicFeature = Feature<"dynamic">;

/**
 * The `dynamic` feature (F9): `createSystem({ …, dynamic: dynamic() })`
 * gives `register`, `assign`, `unregister`, `call`, `isDynamic` and
 * `listDynamic` on `system.constraints`, `resolvers`, `effects` and
 * `derive`, as 1.35 does; the registry is built at the first use. Without
 * it each of the six throws featureMissing("dynamic") on use.
 * `registerModule` and `unregisterModule` need no import.
 */
export const dynamic = (): DynamicFeature => ({
  [FEATURE]: "dynamic",
  install: (ctx) => {
    let kinds: Kinds | undefined;
    ctx.dyn_ = () => (kinds ??= registry(ctx));
  },
});
