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
 * 1.35 has them off unless asked for.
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
 * the factory's export name. Later slices add their slot here: batch,
 * sources, predicates, dynamic.
 */
export const V2_FEATURES: readonly string[] = [
  "inspect",
  "distributable",
  "observe",
  "meta",
  "history",
  "trace",
];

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
 * options leave the slot empty (a V2_TRANSLATED slot is translated instead);
 * `root.createSystem` itself when there are none.
 */
export function withV2Features<F extends (...args: any[]) => any>(
  createSystem: F,
  features: V2Features,
): F {
  if (features.length === 0) {
    return createSystem;
  }
  const wrapped = function createSystemWithFeatures(
    this: unknown,
    ...args: unknown[]
  ) {
    const options = args[0];
    if (options !== null && typeof options === "object") {
      // A copy, never the caller's object: same prototype and descriptors.
      const copy = Object.create(
        Object.getPrototypeOf(options),
        Object.getOwnPropertyDescriptors(options),
      ) as Record<string, unknown>;
      for (const [slot, factory] of features) {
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

/** The `createSystem` a wrapper made here wraps, or undefined for anything else. */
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
  const name = V2_WRAPPED.find((w) => w.subpath === subpath)?.name;
  if (!name || typeof entry[name] !== "function") {
    return entry;
  }
  const features = await loadV2Features(target);

  return features.length === 0
    ? entry
    : { ...entry, [name]: withV2Features(entry[name], features) };
}
