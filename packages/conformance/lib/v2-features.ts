/**
 * Temporary (RFC Q7): delete before the beta tag; replaced by codemod output in v2/tests.
 *
 * core-next makes some parts opt-in imports (`createSystem({ module,
 * inspect: inspect() })`, from `@directive-run/core/inspect`). The ported
 * 1.35 tests call those parts on every system, and must stay unchanged, so
 * on v2 only (the `conformance:v2*` projects, the diff harness's v2 engine,
 * the v2 golden engines) every `createSystem` gets every feature the engine
 * provides, as if the app had imported them all. v1 and local never come
 * here. History and trace are translated instead (V2_TRANSLATED), since
 * 1.35 has them off unless asked for, and a module's batched resolvers and
 * sources are wrapped (V2_DEFINITIONS), since those features sit on a
 * definition, not on the system.
 *
 * Safe before the engine has features: with no `FEATURE` export on the root
 * or no feature entry on disk, `withV2Features` hands back the engine's own
 * `createSystem`, so the suite sees core-next unchanged.
 *
 * This is the one file allowed to wrap the engine (self/engine-identity.test.ts
 * checks that the only non-identical export is a wrapper made here, and that
 * only the files in `V2_SHIM_USERS` import this module).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { nextPackageDir, runtimeTarget } from "./core-entries.js";

/**
 * Each feature core-next offers as an opt-in import. The slot name is the
 * `createSystem` option key, the subpath (`./<slot>`, `src/<slot>.ts`) and
 * the factory's export name, except the V2_DEFINITIONS features, whose
 * factory wraps a definition rather than filling a slot. Predicates (B6-7,
 * F13) and dynamic (B6-8, F9) are slots like the first four: adding one
 * changes nothing a 1.35 test can see except that its data forms run and its
 * register/assign/unregister/call/isDynamic/listDynamic work, as on 1.35.
 */
export const V2_FEATURES: readonly string[] = [
  "inspect",
  "distributable",
  "observe",
  "meta",
  "history",
  "trace",
  "batch",
  "source",
  "predicates",
  "dynamic",
];

/**
 * The features that wrap a definition, not a system slot (B6-5, RFC B5 row
 * F12; B6-6, row F11). In each module `createSystem` is given (`module:`, or
 * each of `modules:`), a resolver whose `batch:` is enabled and not already a
 * `batch()` value gets `batch(config)` (1.35's `{ enabled: true, … }` is the
 * config; `enabled: false` stays as given), and each `sources:` entry not
 * already a `source()` value becomes `source(def)`. A module that needs
 * neither is passed as given (same object); one that does is a copy, never
 * the caller's. The same rule as the engine's own test shims
 * (scripts/v2-test-features `translateModule`).
 */
export const V2_DEFINITIONS: ReadonlySet<string> = new Set(["batch", "source"]);

/**
 * The slots translated from 1.35's option rather than added, because adding
 * one turns the part on (B6-3, RFC B5 rows F1-F3; B6-4, row F4): `history:
 * true` or a config becomes `history(config)`, `zeroConfig` with `history:`
 * absent, undefined or null becomes `history()` in development (1.35's
 * `history ?? isDev`, F3), and anything else (absent, false, null, a
 * `history()` value) is passed as given. `trace:` likewise, without the
 * zeroConfig rule (1.35's zeroConfig leaves trace as given). The same rule
 * as the engine's own test shims (scripts/v2-test-features).
 */
export const V2_TRANSLATED: ReadonlySet<string> = new Set(["history", "trace"]);

/** core-next's feature brand (api/feature.ts `FEATURE`). */
const FEATURE = Symbol.for("directive.feature");

/** The development build, as the running vitest project names it. */
const isDevelopmentBuild = () =>
  process.env.DIRECTIVE_BUILD !== "production" &&
  process.env.NODE_ENV !== "production";

/** 1.35's `history:` or `trace:` value for `options` as core-next's feature. */
function translate(
  slot: string,
  options: Record<string, unknown>,
  factory: Factory,
): unknown {
  const h = options[slot];
  if (h === true || (h !== null && typeof h === "object" && !(FEATURE in h))) {
    return factory(h === true ? {} : h);
  }

  // 1.35: `history ?? isDev` under zeroConfig, so null counts as unset.
  return slot === "history" &&
    h == null &&
    options.zeroConfig &&
    isDevelopmentBuild()
    ? factory()
    : h;
}

/** A copy of `value` with the same prototype and property descriptors. */
const copyOf = <T extends object>(value: T): Record<string, unknown> =>
  Object.create(
    Object.getPrototypeOf(value),
    Object.getOwnPropertyDescriptors(value),
  ) as Record<string, unknown>;

/**
 * `mod` with its enabled `batch:` configs as `batch(config)` and its
 * `sources:` entries as `source(def)` (V2_DEFINITIONS); `mod` itself when
 * nothing needs wrapping or the engine lacks the factory.
 */
export function translateModule(
  mod: unknown,
  factories: { batch?: Factory; source?: Factory },
): unknown {
  if (mod === null || typeof mod !== "object") {
    return mod;
  }
  const m = mod as Record<string, any>;
  const { batch, source } = factories;
  let resolvers: Record<string, unknown> | undefined;
  if (batch && m.resolvers && typeof m.resolvers === "object") {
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
  if (source && m.sources && typeof m.sources === "object") {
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

  return copy;
}

/** `options` with `module:` and each of `modules:` through translateModule. */
function translateModules(
  copy: Record<string, unknown>,
  factories: { batch?: Factory; source?: Factory },
): void {
  if (copy.module !== undefined) {
    copy.module = translateModule(copy.module, factories);
  }
  const mods = copy.modules;
  if (mods !== null && typeof mods === "object" && !Array.isArray(mods)) {
    let out: Record<string, unknown> | undefined;
    for (const ns of Object.keys(mods)) {
      const before = (mods as Record<string, unknown>)[ns];
      const after = translateModule(before, factories);
      if (after !== before) {
        out ??= copyOf(mods);
        out[ns] = after;
      }
    }
    out && (copy.modules = out);
  }
}

/**
 * The exports the shim wraps, by entry: each takes the system's options
 * first. `createTestSystem` too, so a test system carries what a system does.
 * Each entry has an alias module (`lib/v2-<name>.ts`) the v2 projects resolve
 * the specifier to, which imports core-next's file as `alias`.
 */
export const V2_WRAPPED: ReadonlyArray<{
  specifier: string;
  subpath: string;
  name: string;
  module: string;
  alias: string;
}> = [
  {
    specifier: "@directive-run/core",
    subpath: ".",
    name: "createSystem",
    module: "lib/v2-root.ts",
    alias: "#directive-v2-root",
  },
  // B6-5, B6-6: a module built by createModule carries its batched
  // resolvers and sources wrapped (V2_DEFINITIONS), so registerModule and a
  // createSystem the shim does not see both get them.
  {
    specifier: "@directive-run/core",
    subpath: ".",
    name: "createModule",
    module: "lib/v2-root.ts",
    alias: "#directive-v2-root",
  },
  {
    specifier: "@directive-run/core",
    subpath: ".",
    name: "createModuleFactory",
    module: "lib/v2-root.ts",
    alias: "#directive-v2-root",
  },
  {
    specifier: "@directive-run/core/testing",
    subpath: "./testing",
    name: "createTestSystem",
    module: "lib/v2-testing.ts",
    alias: "#directive-v2-testing",
  },
];

/** The files that may import this module (checked by the identity test). */
export const V2_SHIM_USERS: readonly string[] = [
  "lib/v2-root.ts",
  "lib/v2-testing.ts",
  "diff/engines.ts",
  "contracts/lib/golden.ts",
  "self/engine-identity.test.ts",
  "vitest.config.ts",
  // The census models the shim's aliases (V2_WRAPPED), so it reads them.
  "lib/census.ts",
  // The type contracts' core-next fixtures pass every feature (featuresFixture).
  "contracts/lib/types.ts",
];

/**
 * Which core-next build the features load from: its source, or its dist
 * under one export condition (`default` reads the condition-less target).
 */
export type V2Target = "src" | "development" | "production" | "default";

/** The target for the running vitest project, from its env. */
export function v2TargetFromEnv(): V2Target {
  return process.env.DIRECTIVE_V2_TARGET === "dist"
    ? (process.env.DIRECTIVE_BUILD as "development" | "production")
    : "src";
}

/** The file `slot`'s subpath serves for `target`, or undefined if core-next has none. */
export function v2FeatureFile(
  slot: string,
  target: V2Target,
  repoRoot?: string,
): string | undefined {
  const dir = nextPackageDir(repoRoot);
  if (target === "src") {
    const file = join(dir, "src", `${slot}.ts`);

    return existsSync(file) ? file : undefined;
  }
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const entry = (pkg.exports as Record<string, unknown>)[
    slot === "." ? "." : `./${slot}`
  ];
  if (entry === undefined) {
    return undefined;
  }
  const dist = runtimeTarget(
    target === "default" ? entry : (entry as Record<string, unknown>)[target],
  );
  const file = dist ? join(dir, dist) : undefined;

  return file && existsSync(file) ? file : undefined;
}

type Factory = (options?: unknown) => unknown;
export type V2Features = [slot: string, factory: Factory][];

/**
 * The factory of every feature `target` provides. Empty when core-next's
 * root has no `FEATURE` export (core-next before the feature seam).
 */
export async function loadV2Features(target: V2Target): Promise<V2Features> {
  const rootFile =
    target === "src"
      ? join(nextPackageDir(), "src/index.ts")
      : v2FeatureFile(".", target);
  const root = rootFile
    ? ((await import(
        /* @vite-ignore */ pathToFileURL(rootFile).href
      )) as Record<string, unknown>)
    : {};
  if (!("FEATURE" in root)) {
    return [];
  }
  const out: V2Features = [];
  for (const slot of V2_FEATURES) {
    const file = v2FeatureFile(slot, target);
    if (!file) {
      continue;
    }
    const mod = (await import(
      /* @vite-ignore */ pathToFileURL(file).href
    )) as Record<string, unknown>;
    if (typeof mod[slot] === "function") {
      out.push([slot, mod[slot] as Factory]);
    }
  }

  return out;
}

/** Wrappers made here, mapped to the `createSystem` each wraps. */
const WRAPPED = new WeakMap<object, unknown>();

/**
 * `root.createSystem` with every feature in `features` filled in where the
 * options leave the slot empty (a V2_TRANSLATED slot is translated instead,
 * and the modules' definitions are wrapped for the V2_DEFINITIONS ones);
 * `root.createSystem` itself when there are none.
 */
export function withV2Features<F extends (...args: any[]) => any>(
  createSystem: F,
  features: V2Features,
): F {
  if (features.length === 0) {
    return createSystem;
  }
  const defFactories = Object.fromEntries(
    features.filter(([slot]) => V2_DEFINITIONS.has(slot)),
  ) as { batch?: Factory; source?: Factory };
  const wrapped = function createSystemWithFeatures(
    this: unknown,
    ...args: unknown[]
  ) {
    const options = args[0];
    if (options !== null && typeof options === "object") {
      // A copy, never the caller's object: same prototype and descriptors.
      const copy = copyOf(options);
      translateModules(copy, defFactories);
      for (const [slot, factory] of features) {
        if (V2_DEFINITIONS.has(slot)) {
          continue;
        }
        if (V2_TRANSLATED.has(slot)) {
          copy[slot] = translate(slot, copy, factory);
        } else if (copy[slot] == null) {
          copy[slot] = factory();
        }
      }
      args[0] = copy;
    }

    return createSystem.apply(this, args);
  } as unknown as F;
  WRAPPED.set(wrapped, createSystem);

  return wrapped;
}

/**
 * `createModule` (`name` "createModule") or `createModuleFactory` with its
 * config through translateModule (V2_DEFINITIONS); the export itself when
 * the engine has neither definition feature.
 */
export function withV2Definitions<F extends (...args: any[]) => any>(
  fn: F,
  name: "createModule" | "createModuleFactory",
  features: V2Features,
): F {
  const defFactories = Object.fromEntries(
    features.filter(([slot]) => V2_DEFINITIONS.has(slot)),
  ) as { batch?: Factory; source?: Factory };
  if (!defFactories.batch && !defFactories.source) {
    return fn;
  }
  const at = name === "createModule" ? 1 : 0;
  const wrapped = function createModuleWithFeatures(
    this: unknown,
    ...args: unknown[]
  ) {
    args[at] = translateModule(args[at], defFactories);

    return fn.apply(this, args);
  } as unknown as F;
  WRAPPED.set(wrapped, fn);

  return wrapped;
}

/** The export a wrapper made here wraps, or undefined for anything else. */
export function unwrapV2Features(fn: unknown): unknown {
  return typeof fn === "function" ? WRAPPED.get(fn) : undefined;
}

/**
 * An engine entry loaded by file, with the shim applied to the export
 * V2_WRAPPED names for `subpath` (diff/engines.ts, contracts/lib/golden.ts).
 */
export async function applyV2Features<C extends Record<string, any>>(
  entry: C,
  subpath: string,
  target: V2Target,
): Promise<C> {
  const names = V2_WRAPPED.filter(
    (w) => w.subpath === subpath && typeof entry[w.name] === "function",
  ).map((w) => w.name);
  if (names.length === 0) {
    return entry;
  }
  const features = await loadV2Features(target);
  if (features.length === 0) {
    return entry;
  }
  const out: Record<string, any> = { ...entry };
  for (const name of names) {
    out[name] =
      name === "createModule" || name === "createModuleFactory"
        ? withV2Definitions(entry[name], name, features)
        : withV2Features(entry[name], features);
  }

  return out as C;
}
