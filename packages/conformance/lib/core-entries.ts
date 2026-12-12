/**
 * Core's public entry points, derived from its own build config and exports.
 *
 * Shared by the port, the check and the vitest config, so they can never
 * disagree about which specifier maps to which source file. Derived, not
 * hand-written: a new core subpath is picked up without anyone remembering.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Resolve an `exports` condition value to its runtime file: a string is itself;
 * an object resolves through `import`, then `default`, recursing through nested
 * conditions. `types` and the dev/prod build conditions are never the target.
 */
export function runtimeTarget(target: unknown): string | undefined {
  if (typeof target === "string") {
    return target;
  }
  if (!target || typeof target !== "object") {
    return undefined;
  }
  const t = target as Record<string, unknown>;
  for (const key of ["import", "default", "require"]) {
    if (key in t) {
      const found = runtimeTarget(t[key]);
      if (found) {
        return found;
      }
    }
  }

  return undefined;
}

/** The repository this package lives in. */
export const defaultRepoRoot = resolve(here, "../../..");

export interface CoreEntry {
  /** `@directive-run/core` or `@directive-run/core/<subpath>`. */
  specifier: string;
  /** The subpath as written in package.json exports (`.`, `./plugins`). */
  subpath: string;
  /** Absolute path of the source file the entry is built from. */
  file: string;
}

/** Order of preference when a name is exported by more than one entry. */
const PREFERENCE = [
  "@directive-run/core",
  "@directive-run/core/plugins",
  "@directive-run/core/testing",
  "@directive-run/core/adapter-utils",
  "@directive-run/core/worker",
  "@directive-run/core/migration",
  "@directive-run/core/internals",
];

export function coreEntries(repoRoot = defaultRepoRoot): CoreEntry[] {
  const coreRoot = join(repoRoot, "packages/core");
  const tsup = readFileSync(join(coreRoot, "tsup.config.ts"), "utf8");
  const block = tsup.match(/const entry = \{([\s\S]*?)\};/);
  if (!block) {
    throw new Error("cannot find the entry map in core's tsup.config.ts");
  }
  const byDist = new Map<string, string>();
  for (const m of (block[1] as string).matchAll(
    /["']?([\w./-]+)["']?\s*:\s*["'](src\/[\w./-]+\.ts)["']/g,
  )) {
    byDist.set(m[1] as string, m[2] as string);
  }

  const pkg = JSON.parse(readFileSync(join(coreRoot, "package.json"), "utf8"));
  const out: CoreEntry[] = [];
  for (const [subpath, target] of Object.entries(
    pkg.exports as Record<string, unknown>,
  )) {
    const dist = runtimeTarget(target);
    if (!dist) {
      continue;
    }
    const key = dist.replace(/^\.\/dist\//, "").replace(/\.js$/, "");
    const src = byDist.get(key);
    if (!src) {
      throw new Error(`no source entry for core export ${subpath} (${dist})`);
    }
    out.push({
      subpath,
      specifier:
        subpath === "."
          ? "@directive-run/core"
          : `@directive-run/core/${subpath.replace(/^\.\//, "")}`,
      file: resolve(coreRoot, src),
    });
  }
  out.sort(
    (a, b) => PREFERENCE.indexOf(a.specifier) - PREFERENCE.indexOf(b.specifier),
  );

  return out;
}

/** The installed `directive-v1` package (the published reference). */
export const v1PackageDir = resolve(here, "../node_modules/directive-v1");

/**
 * The reference engine's entry points for one build condition, read from the
 * installed package's own exports: `@directive-run/core[/sub]` → the file the
 * published package serves for it. Shared by the vitest config and the
 * differential harness, which loads both engines into one process.
 */
export function v1Entries(
  condition: "development" | "production",
): CoreEntry[] {
  const pkg = JSON.parse(
    readFileSync(join(v1PackageDir, "package.json"), "utf8"),
  );
  const out: CoreEntry[] = [];
  for (const [subpath, target] of Object.entries(
    pkg.exports as Record<string, Record<string, { import?: string }>>,
  )) {
    const file = target[condition]?.import;
    if (!file) {
      throw new Error(`directive-v1 has no ${condition} build for ${subpath}`);
    }
    out.push({
      subpath,
      specifier:
        subpath === "."
          ? "@directive-run/core"
          : `@directive-run/core/${subpath.replace(/^\.\//, "")}`,
      file: join(v1PackageDir, file),
    });
  }

  return out;
}

/**
 * Entries whose core-next source does not sit at core's relative path. Keyed
 * by core's path under `packages/core/src`, valued by core-next's under
 * `packages/core-next/src`. Each named file must exist: a stale row throws
 * instead of falling back to the stub.
 */
export const V2_SOURCE_MOVES: Readonly<Record<string, string>> = {
  // 1.35 keeps it with the other utilities; core-next builds it as its own
  // entry with no engine imports (core-next/tsup.config.ts `stubEntry`).
  "utils/migration.ts": "migration.ts",
};

/** The last layer of the plan: from here every entry must be built. */
export const FINAL_LAYER = "L13";

/** layers.rules.json `current`: the highest layer core-next has built. */
export function currentLayer(repoRoot = defaultRepoRoot): string | null {
  const rules = JSON.parse(
    readFileSync(
      join(repoRoot, "packages/conformance/layers.rules.json"),
      "utf8",
    ),
  );

  return rules.current ?? null;
}

/**
 * The stub fallback, made loud: once `current` is the final layer no entry
 * may resolve to `src/unbuilt.ts`. Throws naming each one that does.
 */
export function assertAllBuilt(
  entries: CoreEntry[],
  current: string | null,
): CoreEntry[] {
  if (current !== FINAL_LAYER) {
    return entries;
  }
  const stubbed = entries
    .filter((e) => e.file.endsWith("/unbuilt.ts"))
    .map((e) => e.specifier);
  if (stubbed.length > 0) {
    throw new Error(
      `layers.rules.json current is ${FINAL_LAYER}, but ${stubbed.join(", ")} resolve${stubbed.length === 1 ? "s" : ""} to core-next's src/unbuilt.ts; map ${stubbed.length === 1 ? "it" : "them"} in V2_SOURCE_MOVES (lib/core-entries.ts) or build ${stubbed.length === 1 ? "it" : "them"}`,
    );
  }

  return entries;
}

/**
 * core-next's file for each core entry point: the same path under
 * `packages/core-next/src` as core's source (or the V2_SOURCE_MOVES row), or
 * `src/unbuilt.ts` while core-next has not built that entry. Shared by the
 * vitest config, the census and the engine-identity test. At the final layer
 * the stub is an error (assertAllBuilt).
 */
export function v2Entries(
  repoRoot = defaultRepoRoot,
  current: string | null = currentLayer(repoRoot),
): CoreEntry[] {
  const coreSrc = join(repoRoot, "packages/core/src");
  const nextSrc = join(repoRoot, "packages/core-next/src");

  return assertAllBuilt(
    coreEntries(repoRoot).map((entry) => {
      const rel = relative(coreSrc, entry.file);
      const moved = V2_SOURCE_MOVES[rel];
      const file = join(nextSrc, moved ?? rel);
      if (moved !== undefined && !existsSync(file)) {
        throw new Error(
          `V2_SOURCE_MOVES maps ${rel} to core-next's src/${moved}, which does not exist`,
        );
      }

      return {
        ...entry,
        file: existsSync(file) ? file : join(nextSrc, "unbuilt.ts"),
      };
    }),
    current,
  );
}

/** core-next's package directory. */
export function nextPackageDir(repoRoot = defaultRepoRoot): string {
  return join(repoRoot, "packages/core-next");
}

/**
 * core-next's built output for each core entry point, for the `:dist`
 * projects: the file core-next's own `exports` serve for the same subpath
 * (`dist/index.js`), or `src/unbuilt.ts` where core-next has not built the
 * entry (as v2Entries). This is what ships: internal members mangled
 * (`mangleProps`). With a `condition`, the build that export condition
 * selects, where the dev check is the literal `true` or `false`; without one,
 * the default build, which reads it from `NODE_ENV` at run time.
 */
export function v2DistEntries(
  repoRoot = defaultRepoRoot,
  condition?: "development" | "production",
): CoreEntry[] {
  const nextRoot = nextPackageDir(repoRoot);
  const pkg = JSON.parse(readFileSync(join(nextRoot, "package.json"), "utf8"));
  const exportsMap = pkg.exports as Record<string, unknown>;
  const current = currentLayer(repoRoot);

  const entries = v2Entries(repoRoot, current).map((entry) => {
    if (entry.file.endsWith("/unbuilt.ts")) {
      return entry;
    }
    const target = exportsMap[entry.subpath];
    let dist: string | undefined;
    if (target !== undefined && condition) {
      // The build that condition selects, as v1Entries picks 1.35's. An
      // exported entry without it is an error, never a silent fallback.
      dist = runtimeTarget((target as Record<string, unknown>)[condition]);
      if (!dist) {
        throw new Error(
          `core-next has no ${condition} build for ${entry.specifier}`,
        );
      }
    } else {
      dist = runtimeTarget(target);
    }
    if (!dist) {
      return { ...entry, file: join(nextRoot, "src/unbuilt.ts") };
    }
    const file = resolve(nextRoot, dist);
    if (!existsSync(file)) {
      throw new Error(
        `core-next has no ${dist} for ${entry.specifier}; run \`pnpm --filter @directive-run/core-next build\``,
      );
    }

    return { ...entry, file };
  });

  return assertAllBuilt(entries, current);
}

/**
 * core-next's opt-in feature entries (RFC B5 §1): every subpath its
 * package.json exports that 1.35 has no entry for (`./history`, `./batch`,
 * …), as `@directive-run/core/<name>`. The v2/tests files import their
 * feature factories from these, so the v2 projects alias each straight to
 * core-next: `src/<name>.ts`, or with `dist` the file core-next's exports
 * serve under `condition` (the condition-less target without one). Derived
 * from core-next's exports, so a new feature entry is picked up without a
 * list to keep.
 */
export function v2FeatureEntries(
  repoRoot = defaultRepoRoot,
  dist?: { condition?: "development" | "production" },
): CoreEntry[] {
  const nextRoot = nextPackageDir(repoRoot);
  const pkg = JSON.parse(readFileSync(join(nextRoot, "package.json"), "utf8"));
  const exportsMap = pkg.exports as Record<string, unknown>;
  const known = new Set(coreEntries(repoRoot).map((e) => e.subpath));

  return Object.keys(exportsMap)
    .filter((subpath) => subpath.startsWith("./") && !known.has(subpath))
    .sort()
    .map((subpath) => {
      const name = subpath.slice(2);
      const specifier = `@directive-run/core/${name}`;
      let file: string;
      if (!dist) {
        file = join(nextRoot, "src", `${name}.ts`);
      } else {
        const target = exportsMap[subpath];
        const rel = runtimeTarget(
          dist.condition
            ? (target as Record<string, unknown>)[dist.condition]
            : target,
        );
        if (!rel) {
          throw new Error(
            `core-next has no ${dist.condition ?? "default"} build for ${specifier}`,
          );
        }
        file = resolve(nextRoot, rel);
      }
      if (!existsSync(file)) {
        throw new Error(
          `core-next exports ${subpath} but has no ${relative(nextRoot, file)}${dist ? "; run `pnpm --filter @directive-run/core-next build`" : ""}`,
        );
      }

      return { specifier, subpath, file };
    });
}
