/**
 * The feature seam (B6-0 of the feature-imports RFC, §2.2 and §2.3): a part
 * an app opts into is a `Feature` value it passes to `createSystem` under
 * the slot's own key (`inspect: inspect()`), imported from the slot's
 * subpath (`@directive-run/core/inspect`). `createSystem` installs each one
 * at the part's fixed place in the wiring order; a slot left empty gets a
 * getter per member that throws `featureMissing` (the getter table).
 *
 * The symbols are registered (`Symbol.for`), so two copies of this module
 * (two entry bundles) agree on them.
 */

import isDevelopment from "#is-development";
import type { WithFeature } from "../types/features.js";
import type { SystemContext, SystemPart } from "./core.js";
import { featureMissing } from "./missing.js";

/** The key a feature value carries its slot name under. */
export const FEATURE: unique symbol = Symbol.for("directive.feature") as never;

/**
 * The slots each system was built with, by system. A WeakMap and not a key on
 * the system, so the system has no own key 1.35's lacks (a plugin listing
 * its symbols finds none). Kept on `globalThis` under a registered symbol, so
 * two copies of this module share it.
 */
const SLOTS = Symbol.for("directive.slots");
const slotsBySystem = (): WeakMap<object, Set<string>> =>
  ((globalThis as { [SLOTS]?: WeakMap<object, Set<string>> })[SLOTS] ??=
    new WeakMap());

/** A feature value: the slot it fills and the part that fills it. */
export interface Feature<K extends string = string, Api = unknown> {
  readonly [FEATURE]: K;
  /** Adds the slot's members to the system (today's `withX` part). */
  install(rt: SystemContext): void;
  /** Type only: the members the slot adds. */
  readonly api_?: Api;
  /**
   * Features this one needs, each installed in its own slot when the caller
   * left that slot empty (Q6: `trace()` brings `inspect()`).
   */
  readonly with_?: readonly Feature[];
}

/**
 * Each system member a slot adds, by slot: the getter table. A slot not
 * listed here (none yet) adds no system member.
 */
const MEMBERS: Record<string, string[]> = {
  meta: ["meta"],
  inspect: ["inspect"],
  observe: ["observe"],
  history: ["history", "onHistoryChange"],
  trace: ["trace"],
  distributable: ["getDistributableSnapshot", "watchDistributableSnapshot"],
};

/**
 * True when `system` was built with `feature` (the factory, a value it made,
 * or the slot's name). Never throws. A type guard: in the true branch each
 * member the slot adds has its configured type (`system.history.goBack()`
 * compiles after `hasFeature(system, history)`); the false branch keeps
 * `system`'s type.
 */
export const hasFeature = <Sys, Name extends string>(
  system: Sys,
  feature: Name | Feature<Name> | (() => Feature<Name>),
): system is Sys & WithFeature<Sys, Name> => {
  const slot =
    typeof feature === "string"
      ? feature
      : (typeof feature === "function" ? feature() : feature)[FEATURE];

  return !!slotsBySystem()
    .get(system as object)
    ?.has(slot);
};

/**
 * Throws `featureMissing(slot, { by })` unless `system` has `slot`: the
 * "requires" rule for an entry that needs a slot (§1.1).
 */
export const requireFeature = (
  system: unknown,
  slot: string,
  by: string,
): void => {
  hasFeature(system, slot) || featureMissing(slot, by);
};

/**
 * The part for slot `slot`: installs `options[slot]` when it is set, and
 * records the slot in `slots`. `false`, like null and undefined, leaves the
 * slot empty, so 1.35's `history: false` still means off.
 */
export const slotPart =
  (options: Record<string, unknown>, slot: string, slots: Set<string>) =>
  (rt: SystemContext): void => {
    const value = options[slot] as Feature | false | undefined;
    if (value == null || value === false) {
      return;
    }
    if (value[FEATURE] !== slot) {
      throw new Error(
        isDevelopment
          ? `[Directive] createSystem's \`${slot}:\` takes ${slot}() from "@directive-run/core/${slot}".`
          : `[Directive] E_FEATURE_INVALID ${slot}`,
      );
    }
    slots.add(slot);
    value.install(rt);
  };

/**
 * F12: a resolver whose `batch:` is enabled needs `batch()` from
 * "@directive-run/core/batch". The first wrapped one installs the batching
 * part (it sets `rt.batch_`); one not wrapped throws featureMissing("batch"),
 * naming the resolver. `enabled: false`, undefined and no key need nothing.
 * Run on `createSystem`'s resolvers and on each one registered later.
 */
export const batchDefs = (
  rt: SystemContext,
  defs: Record<string, any> | undefined,
): void => {
  for (const id of Object.keys(defs ?? {})) {
    const value = defs![id]?.batch;
    if (value?.enabled) {
      value[FEATURE] === "batch"
        ? rt.batch_ || value.install(rt)
        : featureMissing("batch", `resolver "${id}"`, 1);
    }
  }
};

/** F13: each module map that can hold a data form, and the form's key. */
const FORMS: Record<string, string> = {
  constraints: "when",
  effects: "on",
  derive: "compute",
  events: "handler",
};

/**
 * F13: a data form needs `predicates()` from "@directive-run/core/predicates":
 * a constraint's `when`, an effect's `on` (with no `deps`), a derivation's
 * `compute` or an event's `handler` that is set and not a function, or an
 * event's `patch` with no `handler`. On a system without it, one throws
 * featureMissing("predicates"), naming (in development) the definition and
 * its module; function forms need nothing. Run on `createSystem`'s module
 * before any definition registers, and on each definition or module
 * registered later (before B6-7 core-next crashed on the empty slot at the
 * first compute or dispatch, auto-tracked an effect's data `on`, and skipped
 * a constraint's data `when`).
 */
export const predicateDefs = (
  rt: SystemContext,
  mod: Record<string, any>,
): void => {
  for (const map in rt.pred_ ? {} : FORMS) {
    const key = FORMS[map]!;
    for (const id in mod[map]) {
      const def = mod[map][id];
      const form = def?.[key];
      if (
        form === undefined
          ? key === "handler" && def?.patch
          : typeof form !== "function" && !(key === "on" && def.deps)
      ) {
        featureMissing(
          "predicates",
          isDevelopment
            ? `${{ constraints: "constraint", effects: "effect", derive: "derivation" }[map] ?? "event"} "${id.split("::").pop()}" of module "${id.includes("::") ? id.split("::")[0] : mod.id}"`
            : undefined,
        );
      }
    }
  }
};

/**
 * F11: each entry of a module's `sources:` needs `source()` from
 * "@directive-run/core/source". One not wrapped throws
 * featureMissing("source"), naming the module and the key, before the part
 * is installed; then the first wrapped one installs the sources part (it
 * defines the kernel's `sources`), unless the system has it. No key, or an
 * empty map, needs nothing. Run on `createSystem`'s sources (namespaced:
 * `ns::key`, named by its namespace) and on each module registered later.
 */
export const sourceDefs = (
  rt: SystemContext,
  defs: Record<string, any> | undefined,
  moduleId: string,
): void => {
  let first: Feature | undefined;
  for (const id of Object.keys(defs ?? {})) {
    const def = defs![id];
    if (def?.[FEATURE] !== "source") {
      const at = id.indexOf("::");
      featureMissing(
        "source",
        at < 0
          ? `module "${moduleId}" source "${id}"`
          : `module "${id.slice(0, at)}" source "${id.slice(at + 2)}"`,
        1,
      );
    }
    first ??= def;
  }
  first && !rt.kernel.features.sources && first.install(rt);
};

/**
 * The slot values `createSystem` installs: `options`, with each feature a
 * configured feature needs (`with_`) in its slot when that slot is empty
 * (null, undefined or false), so it installs at that slot's own place,
 * before the plugins see the system (Q6).
 */
export const featureValues = (
  options: Record<string, unknown>,
): Record<string, unknown> => {
  const values = { ...options };
  for (const value of Object.values(options)) {
    for (const needed of (value as Feature | null)?.[FEATURE]
      ? ((value as Feature).with_ ?? [])
      : []) {
      values[needed[FEATURE]] ||= needed;
    }
  }

  return values;
};

/**
 * The last part: records `slots` (filled as each slot part installed) on the
 * system, so `hasFeature` answers; gives each member of a slot `values` leaves
 * empty a getter that throws `featureMissing` (the getter table); and, with
 * no constraints and no resolvers, no requirement to explain (1.35). The core
 * runs the plugins' onInit pass after it (core.ts `plugInit_`), so the first
 * onInit already sees all three, and every configured slot whole (B6-4).
 */
export const slotsPart =
  (slots: Set<string>, values: Record<string, unknown>): SystemPart =>
  ({ system }) => {
    slotsBySystem().set(system, slots);
    for (const slot of Object.keys(MEMBERS)) {
      if (!values[slot]) {
        for (const member of MEMBERS[slot]!) {
          // Not enumerable, even over the base system's own `meta: {}` and
          // `trace` getter, so a spread copy (`{ ...system }`) does not call it.
          Object.defineProperty(system, member, {
            configurable: true,
            enumerable: false,
            get: () => featureMissing(slot),
          });
        }
      }
    }
    system.explain ??= () => null;
  };

/**
 * Copies `system`'s slots and featureMissing getters onto `copy`: a spread
 * (`{ ...system }`) drops both.
 */
export const copyFeatureGetters = (system: object, copy: object): void => {
  const slots = slotsBySystem().get(system);
  slots && slotsBySystem().set(copy, slots);
  for (const slot of Object.keys(MEMBERS)) {
    for (const member of MEMBERS[slot]!) {
      const own = Object.getOwnPropertyDescriptor(system, member);
      if (own?.get && !own.enumerable && !(member in copy)) {
        Object.defineProperty(copy, member, own);
      }
    }
  }
};
