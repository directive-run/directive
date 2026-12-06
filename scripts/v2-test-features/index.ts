/**
 * Temporary (RFC Q7): delete before the beta tag; downstream tests move to the codemod's output.
 *
 * What a downstream test file gets for `@directive-run/core` when its suite
 * runs on core-next (`DIRECTIVE_ENGINE=v2`, see `vitest.engine.ts`):
 * core-next unchanged, except that `createSystem` adds every feature the
 * engine provides that the caller did not pass, and `createModule`,
 * `createModuleFactory` and `createSystem` wrap 1.35's enabled `batch:`
 * configs and `sources:` entries in `batch()` and `source()` (defs.ts).
 * Only test files resolve to this module; library code (an adapter's own
 * `createSystem`) still gets plain core-next, so a library path that needs a
 * feature it never installs still fails (packages/query and packages/sources
 * get defs.ts's `createModule` only, library.ts). Never shipped.
 */

import isDevelopment from "#is-development";
import { FEATURE } from "../../packages/core-next/src/api/feature.js";
import { distributable } from "../../packages/core-next/src/distributable.js";
import { dynamic } from "../../packages/core-next/src/dynamic.js";
import { history } from "../../packages/core-next/src/history.js";
import { createSystem as createSystemV2 } from "../../packages/core-next/src/index.js";
import { inspect } from "../../packages/core-next/src/inspect.js";
import { meta } from "../../packages/core-next/src/meta.js";
import { observe } from "../../packages/core-next/src/observe.js";
import { predicates } from "../../packages/core-next/src/predicates.js";
import { trace } from "../../packages/core-next/src/trace.js";
import { translateModules } from "./defs.js";

export * from "../../packages/core-next/src/index.js";
export { createModule, createModuleFactory } from "./defs.js";

/** One value per opt-in slot core-next has; add a slot here when it lands. */
export function withEveryFeature<O extends object>(options: O): O {
  const all: Record<string, () => unknown> = {
    meta,
    inspect,
    observe,
    distributable,
    dynamic,
    predicates,
  };
  // B6-5, B6-6: the module's batched resolvers and sources (defs.ts).
  const out: Record<string, unknown> = translateModules({ ...options });
  for (const [slot, make] of Object.entries(all)) {
    out[slot] ??= make();
  }
  // B6-3: history is translated, not added (1.35 has it off by default):
  // `history: true` or a config becomes `history(config)`, and zeroConfig
  // with no `history:` key becomes `history()` in development (F1, F3).
  const h = out.history as Record<string, unknown> | boolean | undefined;
  if (h === true || (h && typeof h === "object" && !(FEATURE in h))) {
    out.history = history(h === true ? {} : (h as never));
  } else if (h === undefined && out.zeroConfig && isDevelopment) {
    out.history = history();
  }
  // B6-4: trace likewise (off by default in 1.35): `trace: true` or a config
  // becomes `trace(config)` (F4).
  const t = out.trace as Record<string, unknown> | boolean | undefined;
  if (t === true || (t && typeof t === "object" && !(FEATURE in t))) {
    out.trace = trace(t === true ? {} : (t as never));
  }

  return out as O;
}

export const createSystem = ((options: object) =>
  createSystemV2(withEveryFeature(options) as never)) as typeof createSystemV2;
