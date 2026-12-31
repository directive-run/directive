/**
 * The feature parameter of the system types (F15, feature-imports RFC §2.3):
 * `SingleModuleSystem<S, F>` and `NamespacedSystem<M, F>` take the slots the
 * system was built with as `F`. `createSystem` infers it from its options;
 * a hand-written annotation without it has every slot (Q4).
 *
 * An unconfigured slot's member is typed `Missing<K>`: hovering it names the
 * import, and calling it is a compile error naming the import (at runtime
 * its getter throws `featureMissing`). It stays assignable to the configured
 * member's type, so a system built without a slot still passes where
 * `SingleModuleSystem<S>` is annotated.
 */

import type { FEATURE, Feature } from "../api/feature.js";
import type { NamespacedSystem, SingleModuleSystem } from "./composition.js";

/** Each feature slot that adds system members, and those members. */
export interface FeatureMembers {
  meta: "meta";
  inspect: "inspect";
  observe: "observe";
  history: "history" | "onHistoryChange";
  trace: "trace";
  distributable: "getDistributableSnapshot" | "watchDistributableSnapshot";
  /**
   * B6-8 (F9): `system.constraints`, `resolvers`, `effects` and `derive`
   * each carry these (see {@link DynamicSlot}), not `system` itself.
   */
  dynamic: DynamicMember;
}

/**
 * The six methods on each kind's control (`system.constraints`, `resolvers`,
 * `effects`, `derive`) that add, replace and remove definitions at runtime.
 * They need `dynamic()` from "@directive-run/core/dynamic".
 */
export type DynamicMember =
  | "register"
  | "assign"
  | "unregister"
  | "call"
  | "isDynamic"
  | "listDynamic";

/** A feature slot's name. */
export type FeatureName = keyof FeatureMembers;

/** The import to add for slot `K`, as text. */
export type ImportText<K extends string> =
  `pass ${K}() from "@directive-run/core/${K}" to createSystem`;

/** The text an unconfigured slot's member carries: the import to add. */
export interface NotConfigured<K extends string> {
  readonly "Directive: feature not configured": ImportText<K>;
}

// How it works (RFC §2.3): its `this` is the import text, which no object
// and no `void` is, so every call (as a method, destructured, with arguments
// or without) is a compile error whose message names the import. TypeScript
// checks `this` before arity and arguments, and the rest parameter takes any
// arguments, so the error is that one. Still assignable to the configured
// member's type: a target with no `this` does not check it, `unknown` takes
// any argument, and `R` becomes the target's return type. `R` (never by
// default) and not a plain `never`: TypeScript reads a call statement to a
// function declared to return `never` from the system's declared type and
// treats the code after it as unreachable, which would undo `hasFeature`'s
// narrowing at the first `system.history.goBack();` after the probe.
/**
 * The type of a system member whose optional part was not passed to
 * `createSystem`. Calling it is a compile error, and the message names the
 * import to add, for example `pass inspect() from "@directive-run/core/inspect"
 * to createSystem`. After `hasFeature(system, name)` returns true, the member
 * has its real type.
 */
export type Missing<K extends string> = (<R = never>(
  this: ImportText<K>,
  ...args: unknown[]
) => R) &
  NotConfigured<K>;

/** {@link Missing}, under the name the six dynamic methods use. */
export type MissingMethod<K extends string> = Missing<K>;

/**
 * `T` when slot `K` is in `F`, else `Missing<K>` (with `T` alongside for an
 * array member, `system.trace`, so it stays assignable); for an object member
 * (`system.meta`, `system.history`), an object of `Missing<K>` with `T`'s
 * keys (a data key such as `history.currentIndex` keeps its type alongside),
 * so it stays assignable to `T`.
 */
export type Slot<F extends string, K extends FeatureName, T> = K extends F
  ? T
  : T extends (...args: never[]) => unknown
    ? Missing<K>
    : T extends readonly unknown[]
      ? Missing<K> & T
      : {
          readonly [P in keyof T]: T[P] extends (...args: never[]) => unknown
            ? Missing<K>
            : Missing<K> & T[P];
        };

/**
 * A kind's control (`system.constraints`, `resolvers`, `effects`, `derive`)
 * on a system with slots `F`: `T` when `dynamic` is in `F`, else `T` with
 * its six dynamic members typed `MissingMethod<"dynamic">`, so it stays
 * assignable to `T`.
 */
export type DynamicSlot<F extends string, T> = "dynamic" extends F
  ? T
  : Omit<T, DynamicMember> & {
      readonly [P in DynamicMember]: MissingMethod<"dynamic">;
    };

/**
 * The slots an options object configures; `trace()` brings `inspect()` (Q6).
 */
export type FeaturesOf<O> =
  | {
      [K in FeatureName]: O extends { readonly [P in K]: Feature<K, any> }
        ? K
        : never;
    }[FeatureName]
  | (O extends { readonly trace: Feature<"trace", any> } ? "inspect" : never);

/** The feature keys `createSystem` takes. */
export interface FeatureOptions {
  /** `meta()` from "@directive-run/core/meta": adds `system.meta`. */
  meta?: Feature<"meta">;
  /** `inspect()` from "@directive-run/core/inspect": adds `system.inspect()`. */
  inspect?: Feature<"inspect">;
  /** `observe()` from "@directive-run/core/observe": adds `system.observe()`. */
  observe?: Feature<"observe">;
  /**
   * `distributable()` from "@directive-run/core/distributable": adds
   * `getDistributableSnapshot` and `watchDistributableSnapshot`.
   */
  distributable?: Feature<"distributable">;
  /**
   * `predicates()` from "@directive-run/core/predicates": runs the data forms
   * (a constraint's object `when`, an effect's object `on`, an event's
   * `patch`, a derivation's object `compute`). Adds no system member.
   */
  predicates?: Feature<"predicates">;
  /**
   * `dynamic()` from "@directive-run/core/dynamic": adds `register`,
   * `assign`, `unregister`, `call`, `isDynamic` and `listDynamic` to
   * `system.constraints`, `resolvers`, `effects` and `derive`.
   */
  dynamic?: Feature<"dynamic">;
}

/** True when `T` (a system member) is slot `K`'s unconfigured `Missing<K>`. */
type IsMissing<T, K extends string> = T extends NotConfigured<K>
  ? true
  : T extends (...args: never[]) => unknown
    ? false
    : true extends {
          [P in keyof T]: T[P] extends NotConfigured<K> ? true : false;
        }[keyof T]
      ? true
      : false;

/**
 * What `hasFeature(system, feature)` proves about `system` (type only): each
 * member slot `K` adds, with its configured type, when `Sys` types one of
 * them `Missing<K>`. Nothing more for a system whose slot is already
 * configured, a slot that adds no system member (`batch`, `predicates`,
 * `source`, `dynamic`), a slot name only known as a `string`, or a value
 * that is no system with these members.
 *
 * Always with an optional `[FEATURE]` key, which no system has, so the
 * narrowed type is never the system's own type. Without it TypeScript would
 * narrow the unconfigured system back to itself (its `Missing` members are
 * assignable to the configured types), and the false branch of a probe that
 * adds nothing would be `never`: wrong for a system built without the slot
 * but annotated `SingleModuleSystem<S>` (every slot), which still passes.
 */
export type WithFeature<Sys, K extends string> = {
  readonly [FEATURE]?: K;
} & (K extends keyof FeatureMembers
  ? true extends {
      [M in FeatureMembers[K] & keyof Sys]: IsMissing<Sys[M], K>;
    }[FeatureMembers[K] & keyof Sys]
    ? Configured<Sys, FeatureMembers[K]>
    : unknown
  : unknown);

/** Members `M` as a system of `Sys`'s kind with every slot configured has them. */
type Configured<Sys, M> = Sys extends { readonly _mode: "namespaced" }
  ? Pick<NamespacedSystem<any>, M & keyof NamespacedSystem<any>>
  : Pick<SingleModuleSystem<any>, M & keyof SingleModuleSystem<any>>;
