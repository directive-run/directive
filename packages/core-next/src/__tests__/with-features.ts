/**
 * B6-1, B6-2: `createSystem` with every built feature passed (`meta()`,
 * `inspect()`, `observe()` and `distributable()`), for the core-next tests
 * written before those parts became imports. They test what the parts do, not the wiring; the wiring
 * (and the error for an unconfigured slot) is tested in b6-features.test.ts.
 *
 * B6-3: history is translated, not added, as 1.35 has it off by default:
 * `history: true` or a config becomes `history(config)`, and zeroConfig with
 * no `history:` key becomes `history()` in development (1.35's F1, F3).
 *
 * B6-4: trace likewise (off by default in 1.35): `trace: true` or a config
 * becomes `trace(config)` (F4).
 *
 * B6-7: `predicates()` is passed too, so the data forms run as in 1.35 (F13);
 * the error without it is tested in b6-predicates.test.ts.
 *
 * B6-8: `dynamic()` likewise, so register, assign, unregister, call,
 * isDynamic and listDynamic run as in 1.35 (F9); the error without it is
 * tested in b6-dynamic.test.ts.
 */
import isDevelopment from "#is-development";
import { distributable } from "../api/distributable.js";
import { dynamic } from "../api/dynamic.js";
import { FEATURE } from "../api/feature.js";
import { history } from "../api/history.js";
import { inspect } from "../api/inspect.js";
import { meta } from "../api/meta.js";
import { observe } from "../api/observe.js";
import { predicates } from "../api/predicate.js";
import { source } from "../api/sources.js";
import { createSystem as base } from "../api/system.js";
import { trace } from "../api/trace.js";
import type {
  CreateSystemOptionsNamed,
  CreateSystemOptionsSingle,
  HistoryConfig,
  HistoryOption,
  ModuleSchema,
  ModulesMap,
  NamespacedSystem,
  SingleModuleSystem,
  TraceConfig,
  TraceOption,
} from "../types/index.js";

/** 1.35's `history:` and `trace:` shapes, which the tests written for it pass. */
type History135 = {
  history?: HistoryOption | boolean | HistoryConfig;
  trace?: TraceOption | boolean | TraceConfig;
};

/** 1.35's `trace:` option as the feature (F4). */
export const traceOf = (options: Record<string, any>): unknown => {
  const t = options.trace;

  return t === true || (t && typeof t === "object" && !(FEATURE in t))
    ? trace(t === true ? {} : t)
    : t;
};

/** 1.35's `history:` option (and zeroConfig's default) as the feature. */
export const historyOf = (options: Record<string, any>): unknown => {
  const h = options.history;
  if (h === true || (h && typeof h === "object" && !(FEATURE in h))) {
    return history(h === true ? {} : h);
  }

  return h === undefined && options.zeroConfig && isDevelopment ? history() : h;
};

export function createSystem<S extends ModuleSchema>(
  options: Omit<CreateSystemOptionsSingle<S>, "history" | "trace"> & History135,
): SingleModuleSystem<S>;
export function createSystem<const Modules extends ModulesMap>(
  options: Omit<CreateSystemOptionsNamed<Modules>, "history" | "trace"> &
    History135,
): NamespacedSystem<Modules>;
export function createSystem(options: any): any {
  return base({
    meta: meta(),
    inspect: inspect(),
    observe: observe(),
    distributable: distributable(),
    predicates: predicates(),
    dynamic: dynamic(),
    ...options,
    history: historyOf(options),
    trace: traceOf(options),
  });
}

/** B6-6: each entry of a 1.35 `sources:` map wrapped in source() (F11). */
export const sourced = (
  sources: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(sources).map(([key, def]) => [key, source(def as never)]),
  );
