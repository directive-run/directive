/**
 * Temporary (RFC Q7): delete before the beta tag; downstream tests move to the codemod's output.
 *
 * The types `index.ts` gives at run time, for the test pass of a package's
 * `typecheck:v2` (`tsconfig.v2.tests.base.json`): core-next's built types,
 * except that `createSystem` returns a system with every feature slot. The
 * library pass (`tsconfig.v2.base.json`) keeps core-next's own types.
 */

import type {
  CreateSystemOptionsNamed,
  CreateSystemOptionsSingle,
  ModuleSchema,
  ModulesMap,
  NamespacedSystem,
  SingleModuleSystem,
} from "../../packages/core-next/dist/index.js";

export * from "../../packages/core-next/dist/index.js";

/**
 * Every slot `index.ts` adds, spelled out: `FeatureName` would leak an
 * unnameable `FeatureMembers` into adapters' inferred declarations (TS4058).
 */
type Every = "meta" | "inspect" | "observe" | "distributable";

export declare function createSystem<
  S extends ModuleSchema,
  const O extends object = object,
>(options: CreateSystemOptionsSingle<S> & O): SingleModuleSystem<S, Every>;
export declare function createSystem<
  const Modules extends ModulesMap,
  const O extends object = object,
>(
  options: CreateSystemOptionsNamed<Modules> & O,
): NamespacedSystem<Modules, Every>;
