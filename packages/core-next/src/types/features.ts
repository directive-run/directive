/**
 * The feature parameter of the system types (F15, feature-imports RFC §2.3):
 * `SingleModuleSystem<S, F>` and `NamespacedSystem<M, F>` take the slots the
 * system was built with as `F`. `createSystem` infers it from its options;
 * a hand-written annotation without it has every slot (Q4).
 *
 * An unconfigured slot's member is typed `Missing<K>`: hovering it names the
 * import, and calling it returns `never` (at runtime its getter throws
 * `featureMissing`). It stays assignable to the configured member's type, so
 * a system built without a slot still passes where `SingleModuleSystem<S>`
 * is annotated.
 */

import type { Feature } from "../api/feature.js";

/** Each feature slot that adds system members, and those members. */
export interface FeatureMembers {
  meta: "meta";
  inspect: "inspect";
  observe: "observe";
  history: "history" | "onHistoryChange";
  trace: "trace";
  distributable: "getDistributableSnapshot" | "watchDistributableSnapshot";
}

/** A feature slot's name. */
export type FeatureName = keyof FeatureMembers;

/** An unconfigured slot's member. */
export type Missing<K extends string> = (() => never) & {
  readonly "Directive: feature not configured": `pass ${K}() from "@directive-run/core/${K}" to createSystem`;
};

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
}
