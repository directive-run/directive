/**
 * The 2.0 feature factories the harness's own systems pass to core-next.
 *
 * The differential scenarios (diff/), the fuzz model and the golden scripts
 * (contracts/lib/golden.ts) write each system once, in 1.35's form, and run
 * it on every engine. core-next makes some parts opt-in imports
 * (`createSystem({ module, inspect: inspect() })`, from
 * `@directive-run/core/inspect`), so on core-next the harness hands
 * `createSystem` (or `createTestSystem`) those parts as option values, the
 * way a migrated app does: `featureOptions` returns the options it passes,
 * and the engine's own `createSystem` receives them. Nothing wraps the
 * engine (self/engine-identity.test.ts): on v1 and local there are no
 * factories and the options are passed as written.
 *
 * Each kind of feature (lib/v2-normalise.ts V2_FEATURES) is filled the way
 * 1.35 had it:
 * - `builtin` (inspect, observe, meta, dynamic, distributable, predicates):
 *   on in every 1.35 system, so each slot the options leave empty gets the
 *   factory's value;
 * - `option` (history, trace): off in 1.35 unless asked for, so `true` or a
 *   config becomes the factory's value for it and anything else (absent,
 *   false, null, a value already made by the factory) is passed as given
 *   (RFC B5 rows F1-F4; F3: zeroConfig no longer turns history on);
 * - `wrap` (batch, source): on a definition, not the system, so in `module:`
 *   and each of `modules:`, a resolver whose `batch:` is enabled becomes
 *   `batch(config)` and each `sources:` entry becomes `source(def)` (rows
 *   F11, F12). A module that needs neither is passed as given; one that does
 *   is a copy, never the caller's.
 */

import { pathToFileURL } from "node:url";
import {
  type CoreEntry,
  defaultRepoRoot,
  v2FeatureEntries,
} from "../lib/core-entries.js";
import { V2_FEATURES } from "../lib/v2-normalise.js";

type Factory = (config?: unknown) => unknown;

/** Feature name → its factory, from one core-next build. Empty off v2. */
export type Features = Readonly<Record<string, Factory>>;

/** core-next's feature brand (api/feature.ts `FEATURE`). */
const FEATURE = Symbol.for("directive.feature");

const isFeature = (value: unknown) =>
  value !== null && typeof value === "object" && FEATURE in value;

/**
 * core-next's feature entries for one build: its source, or its dist under
 * an export condition (lib/core-entries.ts v2FeatureEntries).
 */
export function featureFiles(
  target: "src" | "development" | "production",
  repoRoot = defaultRepoRoot,
): CoreEntry[] {
  return target === "src"
    ? v2FeatureEntries(repoRoot)
    : v2FeatureEntries(repoRoot, { condition: target });
}

/**
 * Each feature's factory, imported from `entries` (load them after the
 * engine's root, so both share its module instance). An entry that is not a
 * known feature, or exports no factory under its name, is an error.
 */
export async function loadFeatures(entries: CoreEntry[]): Promise<Features> {
  const out: Record<string, Factory> = {};
  for (const entry of entries) {
    const name = entry.subpath.slice(2);
    if (!(name in V2_FEATURES)) {
      throw new Error(
        `core-next exports ${entry.subpath}, which lib/v2-normalise.ts V2_FEATURES does not name`,
      );
    }
    const mod = (await import(
      /* @vite-ignore */ pathToFileURL(entry.file).href
    )) as Record<string, unknown>;
    if (typeof mod[name] !== "function") {
      throw new Error(`${entry.file} has no ${name}() factory`);
    }
    out[name] = mod[name] as Factory;
  }

  return out;
}

/** A copy of `value` with the same prototype and property descriptors. */
const copyOf = (value: object): Record<string, unknown> =>
  Object.create(
    Object.getPrototypeOf(value),
    Object.getOwnPropertyDescriptors(value),
  ) as Record<string, unknown>;

/** `mod` with its enabled `batch:` configs and its sources made by the factories. */
export function featureModule(mod: unknown, features: Features): unknown {
  if (mod === null || typeof mod !== "object") {
    return mod;
  }
  const m = mod as Record<string, any>;
  const { batch, source } = features;
  let resolvers: Record<string, unknown> | undefined;
  if (batch && m.resolvers && typeof m.resolvers === "object") {
    for (const id of Object.keys(m.resolvers)) {
      const def = m.resolvers[id];
      const b = def?.batch;
      if (b && typeof b === "object" && b.enabled && !isFeature(b)) {
        resolvers ??= copyOf(m.resolvers);
        resolvers[id] = { ...def, batch: batch(b) };
      }
    }
  }
  let sources: Record<string, unknown> | undefined;
  if (source && m.sources && typeof m.sources === "object") {
    for (const id of Object.keys(m.sources)) {
      const def = m.sources[id];
      if (def !== null && typeof def === "object" && !isFeature(def)) {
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

  return copy;
}

/**
 * The options to pass core-next's `createSystem` or `createTestSystem` for
 * 1.35's `options`: a copy with every feature filled in as its kind says
 * (see the file comment). `options` itself when `features` is empty (v1,
 * local).
 */
export function featureOptions<O extends Record<string, unknown>>(
  options: O,
  features: Features,
): O {
  if (Object.keys(features).length === 0) {
    return options;
  }
  const out = copyOf(options);
  if (out.module !== undefined) {
    out.module = featureModule(out.module, features);
  }
  const mods = out.modules;
  if (mods !== null && typeof mods === "object" && !Array.isArray(mods)) {
    let next: Record<string, unknown> | undefined;
    for (const ns of Object.keys(mods)) {
      const before = (mods as Record<string, unknown>)[ns];
      const after = featureModule(before, features);
      if (after !== before) {
        next ??= copyOf(mods);
        next[ns] = after;
      }
    }
    next && (out.modules = next);
  }
  for (const [name, factory] of Object.entries(features)) {
    const kind = V2_FEATURES[name];
    if (kind === "builtin" && out[name] == null) {
      out[name] = factory();
    } else if (kind === "option") {
      const value = out[name];
      if (
        value === true ||
        (value !== null && typeof value === "object" && !isFeature(value))
      ) {
        out[name] = factory(value === true ? {} : value);
      }
    }
  }

  return out as O;
}
