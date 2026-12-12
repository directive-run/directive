/**
 * Temporary (RFC Q7): delete before the beta tag; downstream tests move to the codemod's output.
 *
 * The definition half of the v2 test bridge: 1.35's per-definition options
 * as core-next's feature values. A resolver's enabled `batch: { enabled:
 * true, … }` becomes `batch(config)` (B6-5, RFC B5 row F12) and each
 * `sources:` entry becomes `source(def)` (B6-6, row F11); `enabled: false`,
 * a missing key and a value already wrapped are left as given. A module that
 * needs neither is returned as given (same object); one that does is a copy,
 * never the caller's. The same rule as the 2.0 codemod's F11/F12 wrappers
 * (packages/cli/src/lib/migrate-2), which now writes the conformance suite's
 * v2 tests; the conformance shim this was first copied from is gone.
 *
 * `index.ts` uses it for test files. On the owner's decision (2026-12-06,
 * "Bridge now, wrap at split (Recommended)") the library files of
 * packages/query and packages/sources get this module's `createModule` too
 * (`library.ts`), so the module definitions they build carry `source()`
 * until those packages wrap them themselves at the package split. Never
 * shipped.
 */

import { FEATURE } from "../../packages/core-next/src/api/feature.js";
import { batch } from "../../packages/core-next/src/batch.js";
import {
  createModuleFactory as createModuleFactoryV2,
  createModule as createModuleV2,
} from "../../packages/core-next/src/index.js";
import { source } from "../../packages/core-next/src/source.js";

/** A copy of `value` with the same prototype and property descriptors. */
const copyOf = (value: object): Record<string, unknown> =>
  Object.create(
    Object.getPrototypeOf(value),
    Object.getOwnPropertyDescriptors(value),
  ) as Record<string, unknown>;

/**
 * `mod` (a module definition or a createModule config) with its enabled
 * `batch:` configs as `batch(config)` and its `sources:` entries as
 * `source(def)`; `mod` itself when nothing needs wrapping.
 */
export function translateModule<M>(mod: M): M {
  if (mod === null || typeof mod !== "object") {
    return mod;
  }
  const m = mod as Record<string, any>;
  let resolvers: Record<string, unknown> | undefined;
  if (m.resolvers && typeof m.resolvers === "object") {
    for (const id of Object.keys(m.resolvers)) {
      const def = m.resolvers[id];
      const b = def?.batch;
      if (b && typeof b === "object" && b.enabled && !(FEATURE in b)) {
        resolvers ??= copyOf(m.resolvers);
        resolvers[id] = { ...def, batch: batch(b) };
      }
    }
  }
  let sources: Record<string, unknown> | undefined;
  if (m.sources && typeof m.sources === "object") {
    for (const id of Object.keys(m.sources)) {
      const def = m.sources[id];
      if (def !== null && typeof def === "object" && !(FEATURE in def)) {
        sources ??= copyOf(m.sources);
        sources[id] = source(def);
      }
    }
  }
  if (!resolvers && !sources) {
    return mod;
  }
  const copy = copyOf(m);
  resolvers && (copy.resolvers = resolvers);
  sources && (copy.sources = sources);

  return copy as M;
}

/** createSystem's `module:` and each of `modules:` through translateModule. */
export function translateModules<O extends Record<string, unknown>>(
  options: O,
): O {
  const out: Record<string, unknown> = { ...options };
  if (out.module !== undefined) {
    out.module = translateModule(out.module);
  }
  const mods = out.modules;
  if (mods !== null && typeof mods === "object" && !Array.isArray(mods)) {
    let next: Record<string, unknown> | undefined;
    for (const ns of Object.keys(mods)) {
      const before = (mods as Record<string, unknown>)[ns];
      const after = translateModule(before);
      if (after !== before) {
        next ??= copyOf(mods);
        next[ns] = after;
      }
    }
    next && (out.modules = next);
  }

  return out as O;
}

export const createModule = ((id: string, config: object) =>
  createModuleV2(
    id,
    translateModule(config) as never,
  )) as unknown as typeof createModuleV2;

export const createModuleFactory = ((config: object) =>
  createModuleFactoryV2(
    translateModule(config) as never,
  )) as unknown as typeof createModuleFactoryV2;
