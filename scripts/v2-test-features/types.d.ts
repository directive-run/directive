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
  CrossModuleDeps,
  HistoryOption,
  ModuleConfig,
  ModuleConfigWithDeps,
  ModuleDef,
  ModuleSchema,
  ModulesMap,
  NamespacedSystem,
  SingleModuleSystem,
  TraceOption,
} from "../../packages/core-next/dist/index.js";

export * from "../../packages/core-next/dist/index.js";

/**
 * Every slot `index.ts` adds, spelled out: `FeatureName` would leak an
 * unnameable `FeatureMembers` into adapters' inferred declarations (TS4058).
 */
type Every =
  | "meta"
  | "inspect"
  | "observe"
  | "history"
  | "trace"
  | "distributable"
  | "dynamic";

/**
 * 1.35's `sources:` takes each entry as a bare definition; core-next wants
 * `source(def)`. `defs.ts` wraps at run time, so the test pass accepts either.
 */
type LooseSources<C> = Omit<C, "sources"> & {
  sources?: Record<string, unknown>;
};

export declare function createModule<
  const M extends ModuleSchema,
  const Deps extends CrossModuleDeps,
>(
  id: string,
  config: LooseSources<ModuleConfigWithDeps<M, Deps>>,
): ModuleDef<M>;
export declare function createModule<const M extends ModuleSchema>(
  id: string,
  config: LooseSources<ModuleConfig<M>>,
): ModuleDef<M>;
export declare function createModuleFactory<const M extends ModuleSchema>(
  config: LooseSources<ModuleConfig<M>>,
): (name: string) => ModuleDef<M>;
export declare function createModuleFactory<
  const M extends ModuleSchema,
  const Deps extends CrossModuleDeps,
>(
  config: LooseSources<ModuleConfigWithDeps<M, Deps>>,
): (name: string) => ModuleDef<M>;

/** 1.35's `history:` and `trace:` shapes, which `index.ts` translates (B6-3, B6-4). */
type History135 = {
  history?: HistoryOption | boolean | Record<string, unknown>;
  trace?: TraceOption | boolean | Record<string, unknown>;
};

export declare function createSystem<
  S extends ModuleSchema,
  const O extends object = object,
>(
  options: Omit<CreateSystemOptionsSingle<S>, "history" | "trace"> &
    History135 &
    O,
): SingleModuleSystem<S, Every>;
export declare function createSystem<
  const Modules extends ModulesMap,
  const O extends object = object,
>(
  options: Omit<CreateSystemOptionsNamed<Modules>, "history" | "trace"> &
    History135 &
    O,
): NamespacedSystem<Modules, Every>;
