/**
 * Temporary (RFC Q7): delete before the beta tag; downstream tests move to the codemod's output.
 *
 * What a downstream test file gets for `@directive-run/core` when its suite
 * runs on core-next (`DIRECTIVE_ENGINE=v2`, see `vitest.engine.ts`):
 * core-next unchanged, except that `createSystem` adds every feature the
 * engine provides that the caller did not pass. Only test files resolve to
 * this module; library code (an adapter's own `createSystem`) still gets
 * plain core-next, so a library path that needs a feature it never installs
 * still fails. Never shipped.
 */

import { distributable } from "../../packages/core-next/src/distributable.js";
import { createSystem as createSystemV2 } from "../../packages/core-next/src/index.js";
import { inspect } from "../../packages/core-next/src/inspect.js";
import { meta } from "../../packages/core-next/src/meta.js";
import { observe } from "../../packages/core-next/src/observe.js";

export * from "../../packages/core-next/src/index.js";

/** One value per opt-in slot core-next has; add a slot here when it lands. */
export function withEveryFeature<O extends object>(options: O): O {
  const all: Record<string, () => unknown> = {
    meta,
    inspect,
    observe,
    distributable,
  };
  const out: Record<string, unknown> = { ...options };
  for (const [slot, make] of Object.entries(all)) {
    out[slot] ??= make();
  }

  return out as O;
}

export const createSystem = ((options: object) =>
  createSystemV2(withEveryFeature(options) as never)) as typeof createSystemV2;
