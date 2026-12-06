/**
 * B6-1: `createSystem` with every built feature passed (`inspect()` and
 * `distributable()`), for the core-next tests written before those parts
 * became imports. They test what the parts do, not the wiring; the wiring
 * (and the error for an unconfigured slot) is tested in b6-features.test.ts.
 */
import { distributable } from "../api/distributable.js";
import { inspect } from "../api/inspect.js";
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
    inspect: inspect(),
    distributable: distributable(),
    ...options,
  });
}
