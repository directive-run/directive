/**
 * B6-1, B6-2: `createSystem` with every built feature passed (`meta()`,
 * `inspect()`, `observe()` and `distributable()`), for the core-next tests
 * written before those parts became imports. They test what the parts do, not the wiring; the wiring
 * (and the error for an unconfigured slot) is tested in b6-features.test.ts.
 */
import { distributable } from "../api/distributable.js";
import { inspect } from "../api/inspect.js";
import { meta } from "../api/meta.js";
import { observe } from "../api/observe.js";
import { createSystem as base } from "../api/system.js";
import type {
  CreateSystemOptionsNamed,
  CreateSystemOptionsSingle,
  ModuleSchema,
  ModulesMap,
  NamespacedSystem,
  SingleModuleSystem,
} from "../types/index.js";

export function createSystem<S extends ModuleSchema>(
  options: CreateSystemOptionsSingle<S>,
): SingleModuleSystem<S>;
export function createSystem<const Modules extends ModulesMap>(
  options: CreateSystemOptionsNamed<Modules>,
): NamespacedSystem<Modules>;
export function createSystem(options: any): any {
  return base({
    meta: meta(),
    inspect: inspect(),
    observe: observe(),
    distributable: distributable(),
    ...options,
  });
}
