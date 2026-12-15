/**
 * The 1.35 `createSystem`: the system core (core.ts) on its own kernel with
 * every L0 part wired in. Each part is its own module and plugs in through
 * the kernel's feature registry, so a system built from the core without
 * them (`createSystemCore` in core.ts) bundles none of them.
 */

import isDevelopment from "#is-development";
import type { FeaturesOf } from "../types/features.js";
import type {
  CreateSystemOptionsNamed,
  CreateSystemOptionsSingle,
  ModuleSchema as ModuleSchema135,
  ModulesMap,
  NamespacedSystem,
  SingleModuleSystem,
} from "../types/index.js";
import {
  type ErrorSource,
  type SystemPart,
  checkTick,
  createSystemCore,
} from "./core.js";
import { withDefaults } from "./defaults.js";
import { withEffects } from "./effects.js";
import { type ErrorBoundaryConfig, withErrorBoundary } from "./errors.js";
import { withEvict } from "./evict.js";
import {
  batchDefs,
  featureValues,
  predicateDefs,
  slotPart,
  slotsPart,
  sourceDefs,
} from "./feature.js";
import { withModules } from "./modules.js";
import { createNamespacedSystem } from "./namespaced.js";
import { withPlugins } from "./plugins.js";
import { withReconcile } from "./reconcile.js";
import { withRestore } from "./restore.js";
import type { ModuleSchema, System, SystemOptions } from "./types.js";
import { withValidation } from "./validate.js";

export { DirectiveError } from "./core.js";
export { createModule, createModuleFactory } from "./module.js";
export type { ErrorSource };

// The public signatures are 1.35's two overloads, on 1.35's types (src/types/,
// copied from 1.35).
/**
 * Creates a system from one module or several. `{ module }` gives a
 * SingleModuleSystem (`system.facts.token`); `{ modules: { auth, cart } }`
 * gives a NamespacedSystem, with each module's facts under its name
 * (`system.facts.auth.token`). Optional parts are imports passed under their
 * own keys, for example `history: history()` from
 * "@directive-run/core/history"; `hasFeature(system, name)` tells whether one
 * is installed. Throws `E_FEATURE_MISSING` when a definition needs a part
 * that was not imported, such as a module `sources:` entry not wrapped in
 * `source()`.
 *
 * @example
 * ```ts
 * import { createSystem } from "@directive-run/core";
 * import { history } from "@directive-run/core/history";
 *
 * const system = createSystem({ module: counter, history: history() });
 * system.start();
 * ```
 */
export function createSystem<
  S extends ModuleSchema135,
  const O extends object = object,
>(
  options: CreateSystemOptionsSingle<S> & O,
): SingleModuleSystem<S, FeaturesOf<O>>;
export function createSystem<
  const Modules extends ModulesMap,
  const O extends object = object,
>(
  options: CreateSystemOptionsNamed<Modules> & O,
): NamespacedSystem<Modules, FeaturesOf<O>>;
/**
 * @internal The implementation, on core-next's own types (api/types.ts).
 * `O` erases to `any` and `object` is a supertype of both overloads' returns,
 * which is what lets 1.35's overloads sit on it unchanged.
 */
export function createSystem<
  const M extends ModuleSchema,
  O extends SystemOptions<M> = SystemOptions<M>,
>(options: O): object {
  if (!options || (!("module" in options) && !("modules" in options))) {
    throw new Error(
      "[Directive] createSystem requires either `{ module }` (single-module form) or `{ modules: { name: module } }` (namespaced form). Got an options object with neither.",
    );
  }
  // B6-3: `history: history()` from "@directive-run/core/history" (F1);
  // false, null and undefined are off. zeroConfig no longer turns it on (F3).
  const history = !!options.history;
  // B6: the feature slots this system is built with (feature.ts).
  const slots = new Set<string>();
  // With the features a configured one needs (Q6: trace() brings inspect()).
  const values = featureValues(options as Record<string, unknown>);
  const slot = (name: string) => slotPart(values, name, slots);
  const parts: SystemPart[] = [
    // B6-7: `predicates: predicates()` from "@directive-run/core/predicates"
    // (F13); first, so the parts after it read its hooks at registration.
    slot("predicates"),
    // Without it, a data form throws featureMissing("predicates") here,
    // before any definition registers.
    (rt) => predicateDefs(rt, rt.module as never),
    // B6-2: `meta: meta()` from "@directive-run/core/meta" (F7); it freezes
    // the definitions' meta, so without it they are not frozen.
    slot("meta"),
    withEffects,
    // B6-5: a resolver's `batch: batch({…})` from "@directive-run/core/batch"
    // installs the batching part, and an unwrapped enabled one throws (F12);
    // before the resolvers, which take its window from the context.
    (rt) => batchDefs(rt, rt.module.resolvers as never),
    // L2: constraints -> requirements -> resolvers.
    withReconcile,
    // B6-1: `inspect: inspect()` from "@directive-run/core/inspect" (F5).
    slot("inspect"),
    // B6-2: `observe: observe()` from "@directive-run/core/observe" (F6).
    slot("observe"),
    // B6-6: a module's `sources: { k: source(def) }` from
    // "@directive-run/core/source" installs the sources part here, and an
    // unwrapped entry throws (F11).
    (rt) => sourceDefs(rt, rt.module.sources as never, rt.module.id),
    // L5: system.evict() is on every 1.35 system, with or without sources.
    withEvict,
    // L6: restore() is on every 1.35 system, with no import (B6).
    withRestore,
    // L6c: `.default()` fills facts still undefined after initialize ((al)).
    withDefaults,
    // B6-3: `history: history()` from "@directive-run/core/history" (F1).
    slot("history"),
    // B6-8: `dynamic: dynamic()` from "@directive-run/core/dynamic" (F9):
    // register, assign, unregister, call, isDynamic and listDynamic on the
    // four kinds (L10a).
    slot("dynamic"),
    // L10b: registerModule, unregisterModule and relink, on every system;
    // the six members above, which throw featureMissing("dynamic") without
    // the slot (modules.ts).
    withModules,
    // B6-1: `distributable: distributable()` from
    // "@directive-run/core/distributable" (F10).
    slot("distributable"),
    // Its onInit pass starts once the system is complete: the core runs it
    // after the last part, so a configured trace() below is already on the
    // system the first plugin's onInit sees (as in 1.35).
    withPlugins(options.plugins),
    // B6-4: `trace: trace()` from "@directive-run/core/trace" (F4). After
    // the plugins, so `onTraceComplete` follows the hook that settled the
    // run (L9b); its inspect() is in the inspect slot above (Q6).
    slot("trace"),
    // B6: the slot list and an empty slot's featureMissing getters, before
    // the plugins' onInit, which the core runs after the last part (B1).
    slotsPart(slots, values),
  ];
  if (isDevelopment) {
    // Writes are checked in development only, so production drops the part.
    parts.unshift(withValidation);
  }
  // 1.35's zeroConfig sets the four sources to skip; an explicit
  // errorBoundary wins. Without either, the core skips every error.
  const boundary: ErrorBoundaryConfig | undefined = options.zeroConfig
    ? {
        onConstraintError: "skip",
        onResolverError: "skip",
        onEffectError: "skip",
        onDerivationError: "skip",
        ...options.errorBoundary,
      }
    : options.errorBoundary;
  if (boundary) {
    parts.unshift(withErrorBoundary(boundary));
  }

  if ("module" in options) {
    const m = options.module as Record<string, any>;
    // L10: what a running system registers goes in its own maps, not the
    // module's, which another system may share.
    return createSystemCore(
      {
        ...options,
        module: m && {
          ...m,
          schema: { ...m.schema, facts: { ...m.schema?.facts } },
          hooks_: m.hooks ? [m.hooks] : [],
          derive: { ...m.derive },
          events: { ...m.events },
          effects: { ...m.effects },
          sources: { ...m.sources },
          constraints: { ...m.constraints },
          resolvers: { ...m.resolvers },
        },
      } as never,
      parts,
    );
  }
  const modules = options.modules as Record<string, unknown>;
  if (Array.isArray(modules)) {
    throw new Error(
      "[Directive] createSystem expects modules as an object, not an array.\n\nInstead of:\n  createSystem({ modules: [authModule, dataModule] })\n\nUse:\n  createSystem({ modules: { auth: authModule, data: dataModule } })\n\nOr for a single module:\n  createSystem({ module: counterModule })",
    );
  }
  if (
    modules &&
    typeof modules === "object" &&
    "id" in modules &&
    "schema" in modules
  ) {
    throw new Error(
      "[Directive] A single module was passed to `modules:`. For a single module, use `module:` instead:\n\n  createSystem({ module: myModule })\n\nFor multiple modules, wrap in an object:\n  createSystem({ modules: { myName: myModule } })",
    );
  }

  checkTick(options.tickMs);

  return createNamespacedSystem(options, parts, history) as System<M>;
}
