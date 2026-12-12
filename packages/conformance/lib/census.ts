/**
 * The census: after the suite runs, prove it ran everything it should have,
 * the way it should have.
 *
 * Independent of check-expects, which proves the files are right; this
 * proves the run was. A green run that quietly skipped, filtered or dropped
 * tests fails here:
 *
 * - config: the vitest config has exactly the ten projects, each with the
 *   expected root, includes, excludes, setup file, env and core aliases, and
 *   nothing else (no extra setup files, global setup, server deps or mocks);
 * - files: every port ran in every engine project that should run it (on
 *   v2, as its codemod output v2/tests/x, read here as the port tests/x; a
 *   v2 project that runs tests/x itself fails), and the self tests and
 *   tamper tests ran too;
 * - tests: every test passed, except exactly the aheadOfV1 tests on v1, which
 *   were skipped, and on v2 exactly the tests the layer gate skips (files in
 *   the `internals` category, tests above layers.rules.json `current`), each
 *   of which must be skipped; nothing is todo; every statically named test
 *   ran under its name, and each file ran the same tests on v1, local and v2;
 * - aheadOfV1.json: one entry per test, each with a reason, no wildcards;
 * - v2/codemodTodo.json: its total equals oracle-baseline.json
 *   `codemodTodo`, a tighten-only ceiling (checkCodemodTodo);
 * - the differential project: every diff/ file ran, every scenario under
 *   its literal title, nothing skipped; every scenario file has a layer;
 *   every divergences.json entry is complete, signed off and still covers
 *   a difference the run found (none stale).
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Node, Project, type SourceFile } from "ts-morph";
import { PART_NAMES, partLayer } from "../contracts/lib/golden.js";
import { describeDrift, gateBuiltNext } from "../contracts/lib/next-surface.js";
import {
  LIKE,
  PAIR,
  PLUGIN_COUNTERS,
  TEXT,
  canonicalJson,
  isLower,
} from "../diff/fingerprint.js";
import type { Json } from "../diff/normalize.js";
import {
  type CoreEntry,
  coreEntries,
  v2DistEntries,
  v2Entries,
  v2FeatureEntries,
} from "./core-entries.js";
import {
  FUZZ_FLOOR as FLOOR,
  FUZZ_STEP_OPS,
  FUZZ_TRIGGERS,
  FUZZ_V2_FLOOR as V2_FLOOR,
  maxNeverSettles,
  maxRunaways,
} from "./fuzz.js";
import { BASELINE_FILE } from "./guard.js";
import { LAYERS, type Layer, layerIndex, reachesAny } from "./layers.js";
import { staticTests } from "./tests.js";
import { TODO_FILE } from "./v2-tests.js";

/** The fewest fuzz cases a differential run may execute (lib/fuzz.ts). */
export const FUZZ_FLOOR = FLOOR;

/** The fewest fuzz cases compared on v2 when v2 runs anything (lib/fuzz.ts). */
export const FUZZ_V2_FLOOR = V2_FLOOR;

export const ENGINE_PROJECTS = [
  "conformance:v1",
  "conformance:v1:prod",
  "conformance:local",
  "conformance:local:prod",
  "conformance:v2",
  "conformance:v2:prod",
  "conformance:v2:dist",
  "conformance:v2:dist:prod",
] as const;
export const DIFF_PROJECT = "conformance:diff";
export const CHECKS_PROJECT = "conformance:checks";
export const ALL_PROJECTS = [...ENGINE_PROJECTS, DIFF_PROJECT, CHECKS_PROJECT];

export interface JsonReport {
  testResults: Array<{
    name: string;
    assertionResults: Array<{
      ancestorTitles: string[];
      title: string;
      status: string;
    }>;
  }>;
}

interface LayersFile {
  files: Record<
    string,
    {
      category?: string;
      tests: Record<string, { layer?: string; dynamic?: true }>;
    }
  >;
}

/**
 * Whether helpers/layer-gate.ts skips `name` in `file` on v2: an `internals`
 * file, no `current` yet, or a layer above it. The same lookup as the gate's
 * `layerFor`: the exact entry, its numbered duplicates, or else every dynamic
 * entry, at the highest layer among them.
 */
export function v2Skips(
  layers: LayersFile,
  current: string | null,
  file: string,
  name: string,
): boolean {
  const entry = layers.files[file];
  if (!entry) {
    return false;
  }
  if (entry.category === "internals" || current === null) {
    return true;
  }
  const tests = Object.entries(entry.tests);
  const matches = tests.filter(
    ([k]) => k === name || k.startsWith(`${name} #`),
  );
  const pool =
    matches.length > 0 ? matches : tests.filter(([, t]) => t.dynamic);
  if (pool.length === 0) {
    return false;
  }
  const layer = Math.max(...pool.map(([, t]) => Number(t.layer?.slice(1))));

  return layer > Number(current.slice(1));
}

/** The one checks file whose tests may be gated by layer, with a `[Ln]` title. */
export const GOLDEN_FILE = "contracts/golden.test.ts";

/** The `[Ln]` a test title leads with (the title, or one of its ancestors). */
export function layerTag(test: string): string | undefined {
  return /(?:^| > )\[(L\d+)\] /.exec(test)?.[1];
}

/**
 * What is wrong with a layer-tagged test in contracts/golden.test.ts, or null.
 * The tag must be a real layer and the one the test's golden part needs
 * (`partLayer`, named in the title as "the <part> golden"; a title naming no
 * part needs L0), so a title cannot claim a later layer than its features.
 * Then the test is skipped exactly while the tag is above `current`, and
 * passes from then on.
 */
export function goldenTagProblem(
  test: string,
  status: string,
  current: string | null,
): string | null {
  const tag = layerTag(test);
  if (tag === undefined) {
    return null;
  }
  if (!(LAYERS as readonly string[]).includes(tag)) {
    return `is tagged [${tag}], which is not a layer`;
  }
  const named = PART_NAMES.filter((p) => test.includes(`the ${p} golden`));
  const needs = named
    .map((p) => partLayer(p))
    .reduce<Layer>((a, b) => (layerIndex(b) > layerIndex(a) ? b : a), "L0");
  if (tag !== needs) {
    return `is tagged [${tag}] but ${named.length > 0 ? `the ${named.join(" and ")} golden needs` : "a title naming no golden part needs"} ${needs}`;
  }
  const gated =
    current === null || layerIndex(tag as Layer) > layerIndex(current as Layer);
  if (gated && status !== "skipped") {
    return `is above the v2 layer but ${status}`;
  }
  if (!gated && status !== "passed") {
    return status === "skipped"
      ? "is skipped but at or below the v2 layer"
      : `is ${status}`;
  }

  return null;
}

/**
 * The unbuilt core entry points (those core-next maps to src/unbuilt.ts) that
 * `source` names in a quoted specifier: an import, a dynamic import or a mock.
 */
export function unbuiltSpecifiers(
  source: string,
  entries: Array<{ specifier: string; file: string }>,
): string[] {
  return entries
    .filter((e) => e.file.endsWith("/unbuilt.ts"))
    .map((e) => e.specifier)
    .filter((specifier) =>
      ['"', "'", "`"].some((q) => source.includes(`${q}${specifier}${q}`)),
    );
}

/**
 * The tests of a port that reach an unbuilt entry, by test key → the entries.
 * A binding statically imported from an unbuilt entry counts only for the
 * tests that reach it (their own code, their describes' hooks and
 * declarations, file-level code they call); an unbuilt entry named any other
 * way (a dynamic import, a mock, a string) counts for every test.
 */
export function unbuiltReached(
  sf: SourceFile,
  entries: Array<{ specifier: string; file: string }>,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const specs = unbuiltSpecifiers(sf.getFullText(), entries);
  if (specs.length === 0) {
    return out;
  }
  const names = new Map<string, string>();
  let elsewhere: string[] = [];
  const imported = new Set<string>();
  for (const imp of sf.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    if (!specs.includes(spec)) {
      continue;
    }
    imported.add(spec);
    if (imp.isTypeOnly()) {
      continue;
    }
    for (const n of imp.getNamedImports()) {
      if (!n.isTypeOnly()) {
        names.set(n.getAliasNode()?.getText() ?? n.getName(), spec);
      }
    }
    const def = imp.getDefaultImport()?.getText();
    if (def) {
      names.set(def, spec);
    }
    const ns = imp.getNamespaceImport()?.getText();
    if (ns) {
      names.set(ns, spec);
    }
  }
  // Named outside a static import too (or only there): every test reaches it.
  const withoutImports = sf
    .getStatements()
    .filter((st) => !Node.isImportDeclaration(st))
    .map((st) => st.getFullText())
    .join("\n");
  elsewhere = unbuiltSpecifiers(withoutImports, entries);
  for (const test of staticTests(sf)) {
    const reached = new Set(elsewhere);
    for (const [name, spec] of names) {
      if (!reached.has(spec) && reachesAny(test, sf, new Set([name]))) {
        reached.add(spec);
      }
    }
    if (reached.size > 0) {
      out.set(test.key, [...reached].sort());
    }
  }

  return out;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);

    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/**
 * Ports that mock `#is-development` and so run in the `:prod` projects: under
 * `tests` (v1, local), or under `v2/tests`, the codemod's output the v2
 * projects run.
 */
export function prodPorts(
  conformanceRoot: string,
  dir: "tests" | "v2/tests" = "tests",
): string[] {
  return walk(join(conformanceRoot, dir))
    .filter(
      (f) =>
        f.endsWith(".test.ts") &&
        readFileSync(f, "utf8").includes('vi.mock("#is-development"'),
    )
    .map((f) => relative(conformanceRoot, f))
    .sort();
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

/**
 * v2/codemodTodo.json never grows: its `total`, the TODO(directive-2) lines
 * the codemod left in v2/tests (derived by gen:v2, checked fresh by
 * check-expects), must equal `codemodTodo` in oracle-baseline.json. Only
 * oracle:update moves that ceiling, so raising it is a harness change that
 * needs the oracle-change label; a codemod or port change that adds TODOs
 * fails here until it does. The ceiling is tighten-only, like the size
 * budgets: a total below it fails too, until oracle:update lowers it, so a
 * TODO the codemod stopped writing cannot come back unnoticed.
 */
export function checkCodemodTodo(conformanceRoot: string): string[] {
  const path = join(conformanceRoot, TODO_FILE);
  if (!existsSync(path)) {
    return [`${TODO_FILE} is missing; run gen:v2`];
  }
  let todo: { total?: unknown; files?: unknown };
  try {
    todo = readJson(path);
  } catch {
    return [`${TODO_FILE} is not valid JSON`];
  }
  const files = (todo.files ?? {}) as Record<
    string,
    { count?: unknown; reasons?: unknown }
  >;
  const failures: string[] = [];
  let sum = 0;
  for (const [file, entry] of Object.entries(files)) {
    const count = entry?.count;
    if (
      typeof count !== "number" ||
      !Array.isArray(entry.reasons) ||
      entry.reasons.length !== count
    ) {
      failures.push(`${TODO_FILE}: ${file} needs a count equal to its reasons`);
      continue;
    }
    sum += count;
  }
  if (todo.total !== sum) {
    failures.push(
      `${TODO_FILE}: total ${String(todo.total)} is not the sum of its files (${sum})`,
    );
  }
  const ceiling = readJson<{ codemodTodo?: unknown }>(
    join(conformanceRoot, BASELINE_FILE),
  ).codemodTodo;
  if (typeof ceiling !== "number") {
    failures.push(
      `${BASELINE_FILE} has no codemodTodo ceiling; run oracle:update`,
    );
  } else if (sum > ceiling) {
    failures.push(
      `${TODO_FILE}: ${sum} TODO(directive-2) lines in v2/tests, up from ${ceiling} (${BASELINE_FILE} codemodTodo); the list only shrinks, and raising the ceiling means oracle:update in a PR labelled oracle-change`,
    );
  } else if (sum < ceiling) {
    failures.push(
      `${TODO_FILE}: ${sum} TODO(directive-2) lines in v2/tests, down from ${ceiling} (${BASELINE_FILE} codemodTodo); run oracle:update so the ceiling follows and the lines cannot come back`,
    );
  }

  return failures;
}

/** aheadOfV1.json: `{ tests: { [port]: { [test name]: reason } } }`. */
export function checkAheadOfV1(conformanceRoot: string): string[] {
  const failures: string[] = [];
  const ahead = readJson<{ tests?: unknown }>(
    join(conformanceRoot, "aheadOfV1.json"),
  ).tests;
  const layers = readJson<LayersFile>(join(conformanceRoot, "layers.json"));
  if (!ahead || typeof ahead !== "object" || Array.isArray(ahead)) {
    return [
      "aheadOfV1.json: `tests` must be an object of port → { test: reason }",
    ];
  }
  for (const [file, tests] of Object.entries(ahead)) {
    const known = layers.files[file]?.tests;
    if (!known) {
      failures.push(`aheadOfV1.json names ${file}, which is not a port`);
      continue;
    }
    if (!tests || typeof tests !== "object" || Array.isArray(tests)) {
      failures.push(
        `aheadOfV1.json: ${file} must map each test name to a reason (no wildcards)`,
      );
      continue;
    }
    for (const [name, reason] of Object.entries(tests)) {
      if (name.includes("*") || !(name in known)) {
        failures.push(`aheadOfV1.json: ${file} has no test named "${name}"`);
      }
      if (typeof reason !== "string" || reason.trim().length < 10) {
        failures.push(`aheadOfV1.json: "${name}" needs a reason`);
      }
    }
  }

  return failures;
}

type Alias = Array<{ find: RegExp | string; replacement: string }>;

interface ProjectConfig {
  resolve?: { alias?: Alias };
  test?: Record<string, unknown>;
  [key: string]: unknown;
}

/** The port `tests/x` that the v2 projects' `v2/tests/x` is the codemod output of. */
export const V2_TESTS_DIR = "v2/tests/";
export function portOfV2(file: string): string | undefined {
  return file.startsWith(V2_TESTS_DIR) ? file.slice("v2/".length) : undefined;
}

/** The `RegExp.source` an exact-match alias for `specifier` has. */
function exactSource(specifier: string): string {
  return new RegExp(`^${specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)
    .source;
}

function expectedAlias(
  repoRoot: string,
  engine: "v1" | "local" | "v2",
  build: "development" | "production",
  dist = false,
): Record<string, string> {
  const conformanceRoot = join(repoRoot, "packages/conformance");
  const out: Record<string, string> = {};
  if (engine === "v1") {
    const dir = join(conformanceRoot, "node_modules/directive-v1");
    const pkg = readJson<{
      exports: Record<string, Record<string, { import?: string }>>;
    }>(join(dir, "package.json"));
    for (const [subpath, target] of Object.entries(pkg.exports)) {
      const specifier =
        subpath === "."
          ? "@directive-run/core"
          : `@directive-run/core/${subpath.slice(2)}`;
      out[exactSource(specifier)] = join(dir, target[build]?.import ?? "");
    }
  } else {
    const v2 = engine === "v2";
    out[exactSource("#is-development")] = join(
      repoRoot,
      v2
        ? "packages/core-next/src/dev-true.ts"
        : "packages/core/src/dev-true.ts",
    );
    // On v2, each core entry and each of core-next's feature entries
    // (`/history`, `/batch`, …) straight to core-next's file: no module in
    // between (self/engine-identity.test.ts).
    const entries = !v2
      ? coreEntries(repoRoot)
      : [
          ...(dist ? v2DistEntries(repoRoot, build) : v2Entries(repoRoot)),
          ...(dist
            ? v2FeatureEntries(repoRoot, { condition: build })
            : v2FeatureEntries(repoRoot)),
        ];
    for (const entry of entries) {
      out[exactSource(entry.specifier)] = entry.file;
    }
  }

  return out;
}

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a, keepRegExp) === JSON.stringify(b, keepRegExp);

/** JSON.stringify drops a RegExp to `{}`; compare its source and flags. */
function keepRegExp(_key: string, value: unknown): unknown {
  return value instanceof RegExp
    ? `RegExp(${value.source}/${value.flags})`
    : value;
}

/** Problems with the loaded vitest config, against what the census expects. */
export function checkConfig(
  config: { test?: { projects?: ProjectConfig[] } } & Record<string, unknown>,
  repoRoot: string,
): string[] {
  const failures: string[] = [];
  const conformanceRoot = join(repoRoot, "packages/conformance");
  const fail = (m: string) => failures.push(`vitest.config.ts: ${m}`);

  if (!sameJson(Object.keys(config), ["test"])) {
    fail(
      `top level may only hold \`test\`, has ${Object.keys(config).join(", ")}`,
    );
  }
  if (!sameJson(Object.keys(config.test ?? {}), ["projects"])) {
    fail("`test` may only hold `projects`");
  }
  const projects = config.test?.projects ?? [];
  const names = projects.map((p) => p.test?.name);
  if (!sameJson(names, ALL_PROJECTS)) {
    fail(
      `projects must be exactly ${ALL_PROJECTS.join(", ")}; got ${names.join(", ")}`,
    );
  }

  const prod = prodPorts(conformanceRoot);
  const v2Prod = prodPorts(conformanceRoot, "v2/tests");
  const self = ["self/**/*.test.ts"];
  for (const project of projects) {
    const test = project.test ?? {};
    const name = test.name as string;
    if (name === DIFF_PROJECT) {
      const want = {
        test: {
          name,
          root: conformanceRoot,
          environment: "node",
          include: ["diff/**/*.test.ts"],
          // vitest.config.ts says why: the fuzz test's CI time on the census.
          testTimeout: 240_000,
          server: {
            deps: {
              inline: [/[\\/]directive-v1[\\/]/, /@directive-run\+core@/],
            },
          },
        },
      };
      if (!sameJson(project, want)) {
        fail(`${name} differs from ${JSON.stringify(want, keepRegExp)}`);
      }
      continue;
    }
    if (name === CHECKS_PROJECT) {
      const want = {
        test: {
          name,
          root: conformanceRoot,
          environment: "node",
          include: ["scripts/__tests__/**/*.test.ts", "contracts/**/*.test.ts"],
          testTimeout: 120_000,
        },
      };
      if (!sameJson(project, want)) {
        fail(`${name} differs from ${JSON.stringify(want)}`);
      }
      continue;
    }
    const engine = name.includes(":v1")
      ? "v1"
      : name.includes(":v2")
        ? "v2"
        : "local";
    const build = name.endsWith(":prod") ? "production" : "development";
    const dist = name.startsWith("conformance:v2:dist");
    // The v2 projects run the codemod's output (v2/tests), never the ports.
    const ports = engine === "v2" ? v2Prod : prod;
    const want = {
      name,
      root: conformanceRoot,
      globals: true,
      environment: "node",
      include:
        build === "production"
          ? [...ports, ...self]
          : [
              engine === "v2" ? "v2/tests/**/*.test.ts" : "tests/**/*.test.ts",
              ...self,
            ],
      exclude: build === "production" ? [] : ports,
      setupFiles: ["helpers/layer-gate.ts"],
      env: {
        DIRECTIVE_ENGINE: engine,
        DIRECTIVE_BUILD: build,
        ...(dist ? { DIRECTIVE_V2_TARGET: "dist" } : {}),
        ...(dist && build === "production" ? { NODE_ENV: "production" } : {}),
      },
    };
    if (!sameJson(Object.keys(project), ["resolve", "test"])) {
      fail(`${name} may only hold resolve and test`);
    }
    if (!sameJson(test, want)) {
      fail(`${name} test options differ from ${JSON.stringify(want)}`);
    }
    // The first matching alias wins (as in Vite), so the first entry for a
    // key is the one in effect.
    const alias: Record<string, string> = {};
    for (const a of project.resolve?.alias ?? []) {
      const key = a.find instanceof RegExp ? a.find.source : `string:${a.find}`;
      if (!(key in alias)) {
        alias[key] = a.replacement;
      }
    }
    const resolveKeys = Object.keys(project.resolve ?? {});
    if (!sameJson(resolveKeys, ["alias"])) {
      fail(`${name} resolve may only hold alias`);
    }
    const expected = expectedAlias(repoRoot, engine, build, dist);
    const sort = (o: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(o).sort(([a], [b]) => a.localeCompare(b)),
      );
    if (!sameJson(sort(alias), sort(expected))) {
      fail(`${name} aliases differ from ${JSON.stringify(expected)}`);
    }
  }

  return failures;
}

/** Problems with what a run actually did, per project. */
export function census(
  repoRoot: string,
  reports: Partial<Record<string, JsonReport>>,
  // The v2 entry lists, as v2Entries and v2DistEntries return them. A
  // self-test passes its own so the unbuilt-entry rule is exercised whether or
  // not core-next has an unbuilt entry.
  entryLists: { v2: CoreEntry[]; v2Dist: CoreEntry[] } = {
    v2: v2Entries(repoRoot),
    v2Dist: v2DistEntries(repoRoot),
  },
): string[] {
  const failures: string[] = [];
  const fail = (m: string) => failures.push(m);
  const conformanceRoot = join(repoRoot, "packages/conformance");
  const manifest = readJson<Record<string, string>>(
    join(conformanceRoot, "scripts/manifest.json"),
  );
  const layers = readJson<LayersFile>(join(conformanceRoot, "layers.json"));
  const ahead = readJson<{ tests: Record<string, Record<string, string>> }>(
    join(conformanceRoot, "aheadOfV1.json"),
  ).tests;
  const current = readJson<{ current: string | null }>(
    join(conformanceRoot, "layers.rules.json"),
  ).current;
  const prod = new Set(prodPorts(conformanceRoot));
  // The v2 projects' :prod split, read from v2/tests and named by port.
  const v2Prod = new Set(
    prodPorts(conformanceRoot, "v2/tests").map((f) => portOfV2(f) as string),
  );
  if (!sameJson([...v2Prod].sort(), [...prod].sort())) {
    fail(
      `v2/tests: the files that mock #is-development (${[...v2Prod].sort().join(", ")}) are not the ports that do (${[...prod].sort().join(", ")}); run gen:v2`,
    );
  }
  // Files that import an entry core-next has not built: the stub exports
  // nothing useful, so a test that reaches one of its bindings and runs on v2
  // is reading undefined. Only a gated test may reach one.
  const v2Unbuilt = entryLists.v2;
  const v2DistUnbuilt = entryLists.v2Dist;
  const reachedCache = new Map<string, Map<string, string[]>>();
  const unbuiltProject = new Project({ useInMemoryFileSystem: true });
  const importsUnbuilt = (file: string, test: string, dist: boolean) => {
    const cacheKey = `${dist}:${file}`;
    let reached = reachedCache.get(cacheKey);
    if (!reached) {
      // What ran on v2 is the port's codemod output, v2/tests/x.
      reached = unbuiltReached(
        unbuiltProject.createSourceFile(
          `/${file}`,
          readFileSync(join(conformanceRoot, "v2", file), "utf8"),
          { overwrite: true },
        ),
        dist ? v2DistUnbuilt : v2Unbuilt,
      );
      reachedCache.set(cacheKey, reached);
    }
    // The exact key, its numbered duplicates, or (computed titles) any test.
    const matches = [...reached].filter(
      ([k]) => k === test || k.startsWith(`${test} #`),
    );
    const pool = matches.length > 0 ? matches : [...reached];
    const exact = [...reached.keys()].some(
      (k) => k === test || k.startsWith(`${test} #`),
    );
    const known = layers.files[file]?.tests ?? {};
    const isStatic = Object.keys(known).some(
      (k) => (k === test || k.startsWith(`${test} #`)) && !known[k]?.dynamic,
    );

    return [
      ...new Set(
        (exact || !isStatic ? pool : []).flatMap(([, specs]) => specs),
      ),
    ].sort();
  };
  const runnable = Object.keys(manifest).filter((f) => f.endsWith(".test.ts"));
  const selfFiles = walk(join(conformanceRoot, "self"))
    .filter((f) => f.endsWith(".test.ts"))
    .map((f) => relative(conformanceRoot, f));
  const checkFiles = [
    ...walk(join(conformanceRoot, "scripts/__tests__")),
    ...walk(join(conformanceRoot, "contracts")),
  ]
    .filter((f) => f.endsWith(".test.ts"))
    .map((f) => relative(conformanceRoot, f));
  const diffFiles = diffTestFiles(conformanceRoot);
  // One per entry point (on v2, core-next's feature entries too, and the
  // no-default-features check), five shared, and the v1 tarball check on v1.
  const identityTests = (project: string) =>
    coreEntries(repoRoot).length +
    (project.startsWith("conformance:v2")
      ? v2FeatureEntries(repoRoot).length + 1
      : 0) +
    (project.startsWith("conformance:v1") ? 6 : 5);

  const project = new Project({ useInMemoryFileSystem: true });
  const declared = (rel: string, roots?: string[]) =>
    staticTests(
      project.createSourceFile(
        `/${rel}`,
        readFileSync(join(conformanceRoot, rel), "utf8"),
        { overwrite: true },
      ),
      roots,
    );
  const staticCount = (rel: string) => declared(rel).length;

  /** project → file → test names (with status). */
  const ran = new Map<string, Map<string, [string, string][]>>();
  for (const name of ALL_PROJECTS) {
    const report = reports[name];
    if (!report) {
      fail(`${name} produced no report`);
      continue;
    }
    const files = new Map<string, [string, string][]>();
    const isV2 = name.startsWith("conformance:v2");
    for (const file of report.testResults) {
      const rel = relative(conformanceRoot, file.name);
      // A v2 project runs the codemod's output: its v2/tests/x stands for
      // the port tests/x (same test names, check-expects). The port itself
      // or a v2 file anywhere else has no place there.
      if (isV2 && rel.startsWith("tests/")) {
        fail(
          `${name}: ${rel} ran, but the v2 projects run its codemod output v2/${rel}`,
        );
        continue;
      }
      if (!isV2 && rel.startsWith("v2/")) {
        fail(`${name}: ${rel} ran, but only the v2 projects run v2/tests`);
        continue;
      }
      files.set(
        (isV2 ? portOfV2(rel) : undefined) ?? rel,
        file.assertionResults.map((a) => [
          [...a.ancestorTitles, a.title].join(" > "),
          a.status,
        ]),
      );
    }
    ran.set(name, files);
  }

  for (const [name, files] of ran) {
    const isV1 = name.startsWith("conformance:v1");
    const isV2 = name.startsWith("conformance:v2");
    const isProd = name.endsWith(":prod");
    const expected =
      name === CHECKS_PROJECT
        ? checkFiles
        : name === DIFF_PROJECT
          ? diffFiles
          : [
              ...runnable.filter(
                (f) => isProd === (isV2 ? v2Prod : prod).has(f),
              ),
              ...selfFiles,
            ];
    for (const file of expected) {
      if (!files.has(file)) {
        fail(`${name}: ${file} did not run`);
      }
    }
    for (const file of files.keys()) {
      if (!expected.includes(file)) {
        fail(`${name}: ${file} ran but is not part of this project`);
      }
    }

    for (const [file, tests] of files) {
      const skipAllowed = isV1 ? (ahead[file] ?? {}) : {};
      for (const [test, status] of tests) {
        if (isV2 && file.startsWith("tests/")) {
          // The gate decides: what it skips must be skipped, the rest pass.
          const gated = v2Skips(layers, current, file, test);
          const unbuilt =
            status === "skipped"
              ? []
              : importsUnbuilt(
                  file,
                  test,
                  name.startsWith("conformance:v2:dist"),
                );
          if (unbuilt.length > 0) {
            fail(
              `${name}: ${file} > "${test}" ran (${status}) but the file imports ${unbuilt.join(", ")}, which core-next has not built`,
            );
          }
          if (gated && status !== "skipped") {
            fail(
              `${name}: ${file} > "${test}" is above the v2 layer but ${status}`,
            );
          } else if (!gated && status !== "passed") {
            fail(
              `${name}: ${file} > "${test}" is ${status === "skipped" ? "skipped but at or below the v2 layer" : status}`,
            );
          }
          continue;
        }
        // A golden part core-next has not built yet (contracts/golden.test.ts)
        // names its layer in its title, `[Ln]`, and is held to it
        // (goldenTagProblem). Any other skip, in any file, fails below.
        if (
          name === CHECKS_PROJECT &&
          file === GOLDEN_FILE &&
          layerTag(test) !== undefined
        ) {
          const problem = goldenTagProblem(test, status, current);
          if (problem) {
            fail(`${name}: ${file} > "${test}" ${problem}`);
          }
          continue;
        }
        const allowedSkip = test in skipAllowed;
        if (status === "passed" && allowedSkip) {
          fail(
            `${name}: ${file} > "${test}" is in aheadOfV1.json but was not skipped`,
          );
        } else if (status === "skipped" || status === "pending") {
          if (!allowedSkip) {
            fail(`${name}: ${file} > "${test}" was skipped`);
          }
        } else if (status !== "passed") {
          fail(`${name}: ${file} > "${test}" is ${status}`);
        }
      }
      for (const test of Object.keys(skipAllowed)) {
        if (!tests.some(([t]) => t === test)) {
          fail(
            `${name}: aheadOfV1 test ${file} > "${test}" did not run at all`,
          );
        }
      }

      const names = tests.map(([t]) => t);
      const known = layers.files[file]?.tests;
      if (known) {
        const hasDynamic = Object.values(known).some((t) => t.dynamic);
        const stat = Object.entries(known)
          .filter(([, t]) => !t.dynamic)
          .map(([k]) => k.replace(/ #\d+$/, ""));
        for (const key of new Set(stat)) {
          if (!names.includes(key)) {
            fail(`${name}: ${file} > "${key}" did not run`);
          }
        }
        if (!hasDynamic && names.length !== Object.keys(known).length) {
          fail(
            `${name}: ${file} ran ${names.length} tests, layers.json names ${Object.keys(known).length}`,
          );
        }
      } else if (file.startsWith("self/")) {
        if (names.length !== identityTests(name)) {
          fail(
            `${name}: ${file} ran ${names.length} tests, expected ${identityTests(name)}`,
          );
        }
      } else if (name === DIFF_PROJECT) {
        // Every scenario and test is written with a literal title (no loops,
        // no templates), so each one must have run under its own name.
        const tests = declared(file, DIFF_TEST_ROOTS);
        for (const t of tests) {
          if (t.dynamic) {
            fail(`${file}: "${t.key}" has a computed title; write it out`);
          } else if (!names.includes(t.key)) {
            fail(`${name}: ${file} > "${t.key}" did not run`);
          }
        }
        if (names.length !== tests.length) {
          fail(
            `${name}: ${file} ran ${names.length} tests, declares ${tests.length}`,
          );
        }
      } else if (name === CHECKS_PROJECT) {
        if (names.length !== staticCount(file)) {
          fail(
            `${name}: ${file} ran ${names.length} tests, expected ${staticCount(file)}`,
          );
        }
      }
    }
  }

  // Each file runs the same tests on v1, local and v2.
  for (const [a, b] of [
    ["conformance:v1", "conformance:local"],
    ["conformance:v1:prod", "conformance:local:prod"],
    ["conformance:v1", "conformance:v2"],
    ["conformance:v1:prod", "conformance:v2:prod"],
    ["conformance:v1", "conformance:v2:dist"],
    ["conformance:v1:prod", "conformance:v2:dist:prod"],
  ] as const) {
    const left = ran.get(a);
    const right = ran.get(b);
    if (!left || !right) {
      continue;
    }
    for (const [file, tests] of left) {
      // Self-test titles name their engine.
      if (file.startsWith("self/")) {
        continue;
      }
      const other = right.get(file);
      const l = tests.map(([t]) => t).sort();
      const r = (other ?? []).map(([t]) => t).sort();
      if (other && !sameJson(l, r)) {
        fail(`${file}: ${a} and ${b} ran different tests`);
      }
    }
  }

  return failures;
}

/** Calls that register a test in diff/: `it`, `test` and `scenario`. */
export const DIFF_TEST_ROOTS = ["it", "test", "scenario"];

/** Test files of the differential project, relative to packages/conformance. */
export function diffTestFiles(conformanceRoot: string): string[] {
  return walk(join(conformanceRoot, "diff"))
    .filter((f) => f.endsWith(".test.ts"))
    .map((f) => relative(conformanceRoot, f))
    .sort();
}

const LAYER = /^L(?:[0-9]|1[0-3])$/;

/**
 * The name every fuzz case runs under (diff/fuzz/model.ts `toScenario`):
 * the one scenario an `ends` divergence may name, and no hand scenario's.
 */
const FUZZ_SCENARIO = "fuzz";

/** Every `scenario(title, …)` title in diff/, with its file. */
export function scenarioTitles(
  conformanceRoot: string,
): Array<{ file: string; title: string; dynamic: boolean }> {
  const project = new Project({ useInMemoryFileSystem: true });
  const out: Array<{ file: string; title: string; dynamic: boolean }> = [];
  for (const file of diffTestFiles(conformanceRoot)) {
    const sf = project.createSourceFile(
      `/${file}`,
      readFileSync(join(conformanceRoot, file), "utf8"),
      { overwrite: true },
    );
    for (const t of staticTests(sf, ["scenario"])) {
      const title = t.call.getArguments()[0];
      const literal =
        title &&
        (Node.isStringLiteral(title) ||
          Node.isNoSubstitutionTemplateLiteral(title));
      out.push({
        file,
        title: literal ? title.getLiteralText() : (title?.getText() ?? ""),
        dynamic: !literal,
      });
    }
  }

  return out;
}

/**
 * layers.rules.json `scenarios`: every differential scenario, by its title,
 * has a layer, so a v2 run can skip what is above `current`. Titles are
 * unique (a scenario's name is its key in divergences too). The fuzzer
 * places each generated case by the features it uses; diff/self/ always
 * runs.
 */
export function checkScenarioLayers(conformanceRoot: string): string[] {
  const failures: string[] = [];
  const rules = readJson<{ scenarios?: Record<string, unknown> }>(
    join(conformanceRoot, "layers.rules.json"),
  );
  const placed = rules.scenarios ?? {};
  const titles = scenarioTitles(conformanceRoot);
  const seen = new Set<string>();
  for (const { file, title, dynamic } of titles) {
    if (dynamic) {
      failures.push(`${file}: scenario ${title} needs a literal title`);
      continue;
    }
    if (seen.has(title)) {
      failures.push(`${file}: scenario title "${title}" is used twice`);
    }
    seen.add(title);
    if (title === FUZZ_SCENARIO) {
      failures.push(
        `${file}: scenario title "${FUZZ_SCENARIO}" is the fuzz cases' name (divergences for it, \`ends\` included, would apply to this scenario); rename it`,
      );
    }
    const layer = placed[title];
    if (typeof layer !== "string" || !LAYER.test(layer)) {
      failures.push(
        `layers.rules.json: scenario "${title}" (${file}) needs a layer (L0–L13) in \`scenarios\``,
      );
    }
  }
  for (const title of Object.keys(placed)) {
    if (!seen.has(title)) {
      failures.push(
        `layers.rules.json: \`scenarios\` names "${title}", which is not a scenario`,
      );
    }
  }

  return failures;
}

export interface DivergenceEntry {
  id: string;
  scenario: string;
  stream: string;
  kind: string;
  engine?: string;
  step?: number;
  op?: string;
  path?: string;
  ends?: boolean;
  when?: string[];
  during?: unknown;
  group?: string;
  excuses?: unknown;
  bound?: unknown;
  requires?: unknown;
  by?: unknown;
  same?: unknown;
  beforeRead?: unknown;
  acrossChangeset?: unknown;
  fromChangesetEnd?: unknown;
  afterRetryWrite?: unknown;
  afterPausedThrow?: unknown;
  staleLed?: unknown;
  swapOf?: unknown;
  stale?: unknown;
  afterMet?: unknown;
  afterError?: unknown;
  afterCancel?: unknown;
  mispaired?: unknown;
  extraCancelOf?: unknown;
  mispairedBy?: unknown;
  reportedTwice?: unknown;
  secondReportOf?: unknown;
  counterFollows?: unknown;
  snapshotFollows?: unknown;
  afterOp?: unknown;
  repeats?: unknown;
  reason: string;
  approvedBy: string;
  date: string;
}

/** A row t entry's id (`extraCancelOf`): `l3-cand-t-…`, `l9-fuzz-t-…`. */
const ROW_T_ID = /^l\d+-(cand|fuzz)-t-/;

const DIVERGENCE_REQUIRED = [
  "approvedBy",
  "date",
  "id",
  "kind",
  "reason",
  "scenario",
  "stream",
];
const DIVERGENCE_OPTIONAL = [
  "acrossChangeset",
  "afterCancel",
  "afterError",
  "afterMet",
  "afterOp",
  "afterPausedThrow",
  "afterRetryWrite",
  "beforeRead",
  "bound",
  "by",
  "counterFollows",
  "during",
  "ends",
  "engine",
  "excuses",
  "extraCancelOf",
  "fromChangesetEnd",
  "group",
  "mispaired",
  "mispairedBy",
  "op",
  "path",
  "repeats",
  "reportedTwice",
  "requires",
  "same",
  "secondReportOf",
  "snapshotFollows",
  "stale",
  "staleLed",
  "step",
  "swapOf",
  "when",
];
const STREAMS = [
  "hook",
  "observe",
  "notify",
  "console",
  "error",
  "external",
  "state",
  "timers",
];

/**
 * diff/divergences.json: each entry is an intended difference between the
 * engines, signed off by a person (Jason — never an agent), keyed by what
 * differs (scenario, stream, kind; optionally engine, step, op, path) and
 * never by trace index. `used` is the set of ids the run reported covering
 * at least one difference, or null when not known: an entry that covers
 * nothing is stale and fails, so the file can only describe differences
 * that still exist.
 *
 * `ends: true` stops the comparison of a fuzz case at the difference the
 * entry covers (diff/scenario.ts `explain`), so it is valid only on a signed
 * entry for scenario "fuzz", and only a narrow one: for engine "v2" (1.35
 * compared with 1.35, the workspace engine, is never stopped), with an `op`,
 * and with a `path` when the op is "changed" (a field, not the whole entry).
 * An `ends` entry that never stopped a case is stale like any other, and it
 * must carry `when`.
 *
 * `when` (fuzz only) lists trigger names (lib/fuzz.ts `FUZZ_TRIGGERS`): the
 * entry applies only to fuzz cases that have all of them. It must be a
 * non-empty list of known names, each once.
 *
 * `group` (fuzz only) names one signed decision spread over several entries
 * (the shapes one quirk shows in different cases). An entry of a group is
 * stale only when no entry of the group covered a difference; an entry with
 * no group is checked alone. The entries of a group must share `approvedBy`
 * and `when`.
 */
export function checkDivergences(
  conformanceRoot: string,
  used: Set<string> | null,
): string[] {
  const failures: string[] = [];
  const fail = (m: string) => failures.push(`diff/divergences.json: ${m}`);
  let entries: unknown;
  try {
    entries = readJson(join(conformanceRoot, "diff/divergences.json"));
  } catch {
    return ["diff/divergences.json: missing or not JSON"];
  }
  if (!Array.isArray(entries)) {
    return ["diff/divergences.json: must be an array"];
  }
  const ids = new Set<string>();
  // A group is used when any of its entries is; its signature (approvedBy
  // and when) is its first entry's, and every other entry must match it.
  const usedGroups = new Set<string>();
  const groupSignature = new Map<string, { id: string; signature: string }>();
  const signatureOf = (e: Partial<DivergenceEntry>) =>
    JSON.stringify([
      e.approvedBy,
      Array.isArray(e.when) ? [...e.when].sort() : (e.when ?? null),
    ]);
  for (const raw of entries) {
    const e = (raw ?? {}) as Partial<DivergenceEntry>;
    if (
      used &&
      typeof e.group === "string" &&
      typeof e.id === "string" &&
      used.has(e.id)
    ) {
      usedGroups.add(e.group);
    }
  }
  for (const [i, raw] of entries.entries()) {
    const e = (raw ?? {}) as Partial<DivergenceEntry>;
    const label = typeof e.id === "string" && e.id ? e.id : `entry ${i}`;
    const keys = Object.keys(e);
    const missing = DIVERGENCE_REQUIRED.filter((k) => !keys.includes(k));
    const unknown = keys.filter(
      (k) =>
        !DIVERGENCE_REQUIRED.includes(k) && !DIVERGENCE_OPTIONAL.includes(k),
    );
    if (missing.length > 0 || unknown.length > 0) {
      fail(
        `${label} must have ${DIVERGENCE_REQUIRED.join(", ")} (optionally ${DIVERGENCE_OPTIONAL.join(", ")})`,
      );
    }
    if (typeof e.id !== "string" || !e.id) {
      fail(`entry ${i} needs an id`);
    } else if (ids.has(e.id)) {
      fail(`duplicate id ${e.id}`);
    } else {
      ids.add(e.id);
    }
    if (typeof e.scenario !== "string" || !e.scenario) {
      fail(`${label} needs the scenario it applies to`);
    }
    if (typeof e.stream !== "string" || !STREAMS.includes(e.stream)) {
      fail(`${label} stream must be one of ${STREAMS.join(", ")}`);
    }
    if (typeof e.kind !== "string" || !e.kind) {
      fail(`${label} needs the kind of entry it covers`);
    }
    if (e.step !== undefined && !Number.isInteger(e.step)) {
      fail(`${label} step must be an integer`);
    }
    if (
      e.op !== undefined &&
      !["missing", "extra", "changed", "moved"].includes(e.op as string)
    ) {
      fail(`${label} op must be missing, extra, changed or moved`);
    }
    if (e.op === "moved" && e.path !== undefined) {
      fail(
        `${label} has op "moved" and a path: a move names the whole record, and a field that differs is a changed difference of its own`,
      );
    }
    if (typeof e.reason !== "string" || e.reason.trim().length < 10) {
      fail(`${label} needs a reason`);
    }
    if (typeof e.approvedBy !== "string" || !e.approvedBy.trim()) {
      fail(`${label} needs approvedBy (the person who signed it off)`);
    }
    if (e.ends !== undefined) {
      if (e.ends !== true) {
        fail(`${label} ends must be true when given`);
      }
      if (e.scenario !== FUZZ_SCENARIO) {
        fail(
          `${label} has ends, which only a fuzz entry may have (scenario "${FUZZ_SCENARIO}"); a hand scenario is compared to its end`,
        );
      }
      if (typeof e.approvedBy !== "string" || !e.approvedBy.trim()) {
        fail(
          `${label} has ends, which stops comparing a fuzz case, so it must be signed (approvedBy)`,
        );
      }
      if (e.engine !== "v2") {
        fail(
          `${label} has ends, so it must say engine "v2": 1.35 compared with 1.35 is never stopped`,
        );
      }
      if (e.op === undefined) {
        fail(
          `${label} has ends, so it must say which op (missing, extra, changed or moved) stops the case`,
        );
      } else if (e.op === "changed" && e.path === undefined) {
        fail(
          `${label} has ends with op "changed", so it must say the path of the field that changed`,
        );
      }
    }
    if (e.ends !== undefined && e.when === undefined) {
      fail(
        `${label} has ends, so it must say when (the triggers a case needs for its quirk): an \`ends\` entry for every fuzz case would stop cases that cannot show the quirk`,
      );
    }
    if (e.when !== undefined) {
      if (e.scenario !== FUZZ_SCENARIO) {
        fail(
          `${label} has when, which only a fuzz entry may have (scenario "${FUZZ_SCENARIO}"); a hand scenario has no triggers`,
        );
      }
      const known: readonly string[] = FUZZ_TRIGGERS;
      if (
        !Array.isArray(e.when) ||
        e.when.length === 0 ||
        e.when.some((t) => typeof t !== "string")
      ) {
        fail(`${label} when must be a non-empty list of trigger names`);
      } else {
        for (const t of e.when.filter((t) => !known.includes(t))) {
          fail(
            `${label} when has unknown trigger "${t}" (one of ${known.join(", ")})`,
          );
        }
        if (new Set(e.when).size !== e.when.length) {
          fail(`${label} when lists a trigger twice`);
        }
      }
    }
    if (e.during !== undefined) {
      if (e.scenario !== FUZZ_SCENARIO) {
        fail(
          `${label} has during, which only a fuzz entry may have (scenario "${FUZZ_SCENARIO}"); a hand scenario names its step`,
        );
      }
      if (!FUZZ_STEP_OPS.includes(e.during as string)) {
        fail(
          `${label} during must be a fuzz step op (one of ${FUZZ_STEP_OPS.join(", ")})`,
        );
      }
    }
    if (e.requires !== undefined) {
      const r = e.requires as Record<string, unknown> | null;
      if (e.scenario !== FUZZ_SCENARIO) {
        fail(
          `${label} has requires, which only a fuzz entry may have (scenario "${FUZZ_SCENARIO}"): it reads the case's other differences`,
        );
      }
      if (
        typeof r !== "object" ||
        r === null ||
        typeof r.stream !== "string" ||
        typeof r.kind !== "string" ||
        !["missing", "extra", "changed", "moved"].includes(r.op as string) ||
        Object.keys(r).some(
          (k) =>
            !["stream", "kind", "op", "bound", "order", "same"].includes(k),
        ) ||
        (r.order !== undefined && r.order !== "any") ||
        (r.same !== undefined && (typeof r.same !== "string" || !r.same)) ||
        (r.bound !== undefined &&
          !Array.isArray((r.bound as { match?: unknown })?.match))
      ) {
        fail(
          `${label} requires must be { stream, kind, op, bound? }: the difference the case must also hold, at or before the one covered`,
        );
      }
    }
    if (
      e.afterOp !== undefined &&
      (e.scenario !== FUZZ_SCENARIO ||
        !(typeof e.afterOp === "string"
          ? FUZZ_STEP_OPS.includes(e.afterOp)
          : Array.isArray(e.afterOp) &&
            e.afterOp.length > 1 &&
            new Set(e.afterOp).size === e.afterOp.length &&
            e.afterOp.every(
              (op) => typeof op === "string" && FUZZ_STEP_OPS.includes(op),
            )))
    ) {
      fail(
        `${label} afterOp must be a fuzz step op (one of ${FUZZ_STEP_OPS.join(", ")}), or a list of two or more distinct ones, on a fuzz entry only`,
      );
    }
    if (
      e.repeats !== undefined &&
      (e.repeats !== true || e.scenario !== FUZZ_SCENARIO || e.op !== "missing")
    ) {
      fail(
        `${label} repeats must be true, on a fuzz entry of op "missing" only: it covers a record the reference made more times in its step than the engine did`,
      );
    }
    if (
      e.by !== undefined &&
      (e.op !== "moved" || ![1, -1, 0].includes(e.by as number))
    ) {
      fail(
        `${label} has by, which only a moved entry may have, as 1 (one step later), -1 (one step earlier) or 0 (earlier in the same step)`,
      );
    }
    if (
      e.beforeRead !== undefined &&
      (e.beforeRead !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "moved" ||
        e.by !== undefined ||
        typeof e.same !== "string" ||
        !["onDerivationCompute", "derivation.compute"].includes(
          e.kind as string,
        ))
    ) {
      fail(
        `${label} beforeRead must be true, on a fuzz entry of op "moved" with a same path and no by, for a compute record (onDerivationCompute or derivation.compute) only: it covers a compute the engine made one or more steps earlier, before 1.35's next read`,
      );
    }
    if (
      e.acrossChangeset !== undefined &&
      (e.acrossChangeset !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "changed" ||
        e.stream !== "hook" ||
        !(
          e.kind === "onFactsBatch" ||
          (e.kind === "onHistoryNavigate" && e.path === "args[1]")
        ) ||
        e.during !== "back")
    ) {
      fail(
        `${label} acrossChangeset must be true, on a fuzz entry of op "changed" for hook onFactsBatch, or hook onHistoryNavigate at path "args[1]", during "back" only: it covers a restore's batch, or the navigate call's landing index, in a back that crosses a closed changeset`,
      );
    }
    if (
      e.fromChangesetEnd !== undefined &&
      (e.fromChangesetEnd !== true ||
        e.acrossChangeset !== undefined ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "changed" ||
        e.stream !== "hook" ||
        !(
          e.kind === "onFactsBatch" ||
          (e.kind === "onHistoryNavigate" && e.path === "args[1]")
        ) ||
        e.during !== "back")
    ) {
      fail(
        `${label} fromChangesetEnd must be true, without acrossChangeset, on a fuzz entry of op "changed" for hook onFactsBatch, or hook onHistoryNavigate at path "args[1]", during "back" only: it covers a restore's batch, or the navigate call's landing index, in a back of two or more steps from a closed changeset's own end`,
      );
    }
    if (
      e.afterPausedThrow !== undefined &&
      (e.afterPausedThrow !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.group !== "row-ay" ||
        !Array.isArray(e.when) ||
        !e.when.includes("navigatedPaused") ||
        e.bound === undefined)
    ) {
      fail(
        `${label} afterPausedThrow must be true, on a fuzz entry of group "row-ay" with when "navigatedPaused" and a bound only: it covers a difference after a navigation that threw on both engines while paused`,
      );
    }
    if (
      e.afterRetryWrite !== undefined &&
      (e.afterRetryWrite !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "missing" ||
        e.ends !== undefined ||
        !Array.isArray(e.when) ||
        !e.when.includes("resolverRetry") ||
        ![
          "external/wrote",
          "hook/onResolverComplete",
          "observe/resolver.complete",
          "hook/onRequirementMet",
          "observe/requirement.met",
        ].includes(`${e.stream}/${e.kind}`))
    ) {
      fail(
        `${label} afterRetryWrite must be true, on a fuzz entry of op "missing" with when "resolverRetry" and no ends, for a run's completion record (external wrote, onResolverComplete, resolver.complete, onRequirementMet or requirement.met) only: it covers the completion of a run the engine cancelled in the pass after the write of row a's re-dispatched run`,
      );
    }
    if (
      e.staleLed !== undefined &&
      (e.staleLed !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.stream !== "hook" ||
        e.kind !== "onDerivationInvalidate" ||
        !(e.op === "extra" || (e.op === "changed" && e.path === "args[0]")) ||
        e.ends !== undefined ||
        e.stale !== undefined ||
        !Array.isArray(e.when) ||
        !e.when.includes("watchIncludesFacts"))
    ) {
      fail(
        `${label} staleLed must be true, on a fuzz entry for hook onDerivationInvalidate of op "extra" or op "changed" at args[0], with when "watchIncludesFacts" and no ends or stale: it covers the two differences of a run of invalidations 2.0 opens with a derivation that is stale on 1.35`,
      );
    }
    if (
      e.swapOf !== undefined &&
      (!Array.isArray(e.swapOf) ||
        e.swapOf.length === 0 ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "changed" ||
        e.path !== "args[0].$error.sourceId" ||
        e.stream !== "hook" ||
        !["onError", "onErrorRecovery"].includes(e.kind as string) ||
        e.ends !== undefined ||
        !Array.isArray(e.when) ||
        !e.when.includes("watchIncludesFacts") ||
        !(e.swapOf as unknown[]).every((id) => {
          const named = entries.find(
            (x) => (x as Partial<DivergenceEntry> | null)?.id === id,
          ) as Partial<DivergenceEntry> | undefined;

          return (
            named !== undefined &&
            named.group === e.group &&
            named.swapOf === undefined &&
            ((named.op === "changed" &&
              named.stream === e.stream &&
              named.kind === e.kind) ||
              (named.op === "extra" &&
                named.stream === "console" &&
                named.kind === "warn"))
          );
        }) ||
        !["changed", "extra"].every((op) =>
          (e.swapOf as unknown[]).some(
            (id) =>
              (
                entries.find(
                  (x) => (x as Partial<DivergenceEntry> | null)?.id === id,
                ) as Partial<DivergenceEntry> | undefined
              )?.op === op,
          ),
        ))
    ) {
      fail(
        `${label} swapOf must list entries of its own group, at least one of op "changed" for its own hook and one of op "extra" for a console warning, none with swapOf, on a fuzz entry of op "changed" at args[0].$error.sourceId for hook onError or onErrorRecovery with when "watchIncludesFacts" and no ends: it covers one half of a swap whose other half a listed entry covers`,
      );
    }
    if (
      e.same !== undefined &&
      (e.op !== "moved" || typeof e.same !== "string" || !e.same)
    ) {
      fail(
        `${label} has same, which only a moved entry may have: the path both records must hold equal`,
      );
    }
    if (
      e.stale !== undefined &&
      (e.stale !== true || e.scenario !== FUZZ_SCENARIO)
    ) {
      fail(
        `${label} stale must be true, on a fuzz entry only: it covers a derivation's record while the reference's last compute of it threw or never ran`,
      );
    }
    if (
      e.afterMet !== undefined &&
      (e.afterMet !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "missing")
    ) {
      fail(
        `${label} afterMet must be true, on a fuzz entry of op "missing" only: it covers a requirement's cancel record only after both engines reported the requirement met`,
      );
    }
    if (
      e.afterError !== undefined &&
      (e.afterError !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "missing")
    ) {
      fail(
        `${label} afterError must be true, on a fuzz entry of op "missing" only: it covers a requirement's cancel record only after both engines reported the requirement's run failed`,
      );
    }
    if (
      e.afterCancel !== undefined &&
      (e.afterCancel !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        (e.op !== "missing" && e.op !== "changed"))
    ) {
      fail(
        `${label} afterCancel must be true, on a fuzz entry of op "missing" or "changed" only: it covers a requirement's cancel record (or, changed, its pairing with another requirement's cancel that both engines made) only after both engines reported the requirement's run's outcome (complete and met, or its error) and one cancel of it`,
      );
    }
    if (
      e.mispaired !== undefined &&
      (e.mispaired !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        (e.op !== "missing" && e.op !== "changed"))
    ) {
      fail(
        `${label} mispaired must be true, on a fuzz entry of op "changed" or "missing" only: it covers a cancel record's pairing with another requirement's cancel that both engines made (changed), or 1.35's own cancel of that other requirement left unpaired (missing)`,
      );
    }
    if (
      e.mispaired === true &&
      e.op === "changed" &&
      e.extraCancelOf === undefined
    ) {
      fail(
        `${label} is a changed entry with mispaired, so it needs extraCancelOf: the approved row t entries that decide 1.35's side of the pair (without it it excuses any cancel 1.35 adds)`,
      );
    }
    if (
      e.mispaired === true &&
      e.op === "missing" &&
      e.mispairedBy === undefined
    ) {
      fail(
        `${label} is a missing entry with mispaired, so it needs mispairedBy: the changed entries that must cover the pair (without it it excuses the unpaired cancel of a pair nothing approves)`,
      );
    }
    if (
      e.reportedTwice !== undefined &&
      (e.reportedTwice !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.stream !== "hook" ||
        (e.kind !== "onError" && e.kind !== "onErrorRecovery") ||
        (e.op !== "missing" && e.op !== "changed") ||
        e.ends !== undefined ||
        e.requires !== undefined)
    ) {
      fail(
        `${label} reportedTwice must be true, on a fuzz entry of an onError or onErrorRecovery hook of op "missing" or "changed", with no ends or requires: it covers an error report 1.35 made twice for one failure (missing), or that second report's pairing with the engine's next report (changed)`,
      );
    }
    if (
      e.reportedTwice === true &&
      e.op === "changed" &&
      e.secondReportOf === undefined
    ) {
      fail(
        `${label} is a changed entry with reportedTwice, so it needs secondReportOf: the row's missing entries that decide 1.35's side of the pair (without it it excuses any report 1.35 doubles)`,
      );
    }
    if (e.secondReportOf !== undefined) {
      const listed = e.secondReportOf;
      if (
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "changed" ||
        e.reportedTwice !== true ||
        !Array.isArray(listed) ||
        listed.length === 0 ||
        listed.some((x) => typeof x !== "string") ||
        new Set(listed).size !== listed.length
      ) {
        fail(
          `${label} secondReportOf must be a non-empty list of distinct entry ids, on a fuzz entry of op "changed" with reportedTwice only: the row's missing entries, one of which must cover 1.35's record of the pair as a missing record`,
        );
      } else {
        for (const id of listed as string[]) {
          const other = (entries as (Partial<DivergenceEntry> | null)[]).find(
            (x) => x?.id === id,
          );
          if (
            !other ||
            other.scenario !== FUZZ_SCENARIO ||
            other.op !== "missing" ||
            other.engine !== e.engine ||
            other.stream !== e.stream ||
            other.kind !== e.kind ||
            other.reportedTwice !== true ||
            other.group !== e.group ||
            other.bound === undefined ||
            other.when === undefined
          ) {
            fail(
              `${label} secondReportOf names ${id}, which must be a fuzz entry of op "missing" on the same engine, stream, kind and group, with reportedTwice, a bound and \`when\`: the row's entry for the report 1.35 makes again`,
            );
          }
        }
      }
    }
    if (e.mispairedBy !== undefined) {
      const listed = e.mispairedBy;
      if (
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "missing" ||
        e.mispaired !== true ||
        !Array.isArray(listed) ||
        listed.length === 0 ||
        listed.some((x) => typeof x !== "string") ||
        new Set(listed).size !== listed.length
      ) {
        fail(
          `${label} mispairedBy must be a non-empty list of distinct entry ids, on a fuzz entry of op "missing" with mispaired only: the changed entries, one of which must cover the pair that left this cancel unpaired`,
        );
      } else {
        for (const id of listed as string[]) {
          const other = (entries as (Partial<DivergenceEntry> | null)[]).find(
            (x) => x?.id === id,
          );
          if (
            !other ||
            other.scenario !== FUZZ_SCENARIO ||
            other.op !== "changed" ||
            other.engine !== e.engine ||
            other.stream !== e.stream ||
            other.kind !== e.kind ||
            other.mispaired !== true ||
            other.extraCancelOf === undefined
          ) {
            fail(
              `${label} mispairedBy names ${id}, which must be a fuzz entry of op "changed" on the same engine, stream and kind, with mispaired and extraCancelOf: the shared mispairing rule's entry for the pair`,
            );
          }
        }
      }
    }
    if (e.extraCancelOf !== undefined) {
      const listed = e.extraCancelOf;
      if (
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "changed" ||
        e.mispaired !== true ||
        !Array.isArray(listed) ||
        listed.length === 0 ||
        listed.some((x) => typeof x !== "string") ||
        new Set(listed).size !== listed.length
      ) {
        fail(
          `${label} extraCancelOf must be a non-empty list of distinct entry ids, on a fuzz entry of op "changed" with mispaired only: the approved row t entries, one of which must cover 1.35's record of the pair as a missing record`,
        );
      } else {
        for (const id of listed as string[]) {
          const other = (entries as (Partial<DivergenceEntry> | null)[]).find(
            (x) => x?.id === id,
          );
          if (
            !other ||
            !ROW_T_ID.test(id) ||
            other.scenario !== FUZZ_SCENARIO ||
            other.op !== "missing" ||
            other.engine !== e.engine ||
            other.stream !== e.stream ||
            other.kind !== e.kind ||
            other.bound === undefined ||
            other.requires !== undefined ||
            other.mispaired !== undefined
          ) {
            fail(
              `${label} extraCancelOf names ${id}, which must be a row t fuzz entry of op "missing" on the same engine, stream and kind, with a bound and no requires or mispaired: an approved exception for a cancel record 1.35 makes and the engine does not`,
            );
          }
        }
      }
    }
    if (
      e.counterFollows !== undefined &&
      (e.counterFollows !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "changed" ||
        e.stream !== "external" ||
        typeof e.kind !== "string" ||
        PLUGIN_COUNTERS[e.kind] === undefined ||
        e.excuses !== undefined ||
        e.requires !== undefined ||
        e.bound !== undefined ||
        e.ends !== undefined)
    ) {
      fail(
        `${label} counterFollows must be true, on a fuzz entry of op "changed" on stream "external" of a plugin kind PLUGIN_COUNTERS maps (${Object.keys(PLUGIN_COUNTERS).join(", ")}), with no excuses, requires, bound or ends: it covers a plugin counter only by the records other approved entries explain`,
      );
    }
    if (
      e.snapshotFollows !== undefined &&
      (e.snapshotFollows !== true ||
        e.scenario !== FUZZ_SCENARIO ||
        e.op !== "changed" ||
        e.stream !== "external" ||
        e.kind !== "history" ||
        e.path !== "data[1]" ||
        e.group !== "row-ay" ||
        !Array.isArray(e.when) ||
        !e.when.includes("navigatedPaused") ||
        e.excuses !== undefined ||
        e.requires !== undefined ||
        e.bound !== undefined ||
        e.ends !== undefined)
    ) {
      fail(
        `${label} snapshotFollows must be true, on a fuzz entry of op "changed" on stream "external" of kind "history" at path "data[1]", in group "row-ay" with \`when\` navigatedPaused, with no excuses, requires, bound or ends: it covers a history record's ids, index and length only by the missing snapshots row (ay)'s entries explain`,
      );
    }
    if (
      e.kind === "*" &&
      (e.stream !== "notify" ||
        e.scenario !== FUZZ_SCENARIO ||
        !Array.isArray((e.bound as { match?: unknown } | undefined)?.match))
    ) {
      fail(
        `${label} has kind "*", which only a fuzz notify entry with a bound may have`,
      );
    }
    if (e.group !== undefined) {
      if (e.scenario !== FUZZ_SCENARIO) {
        fail(
          `${label} has group, which only a fuzz entry may have (scenario "${FUZZ_SCENARIO}")`,
        );
      }
      if (typeof e.group !== "string" || !e.group.trim()) {
        fail(`${label} group must be a non-empty name`);
      } else {
        const first = groupSignature.get(e.group);
        if (!first) {
          groupSignature.set(e.group, { id: label, signature: signatureOf(e) });
        } else if (first.signature !== signatureOf(e)) {
          fail(
            `${label} is in group "${e.group}" but its approvedBy or when differs from ${first.id}'s: a group is one signed decision`,
          );
        }
      }
    }
    if (typeof e.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) {
      fail(`${label} needs a YYYY-MM-DD date`);
    }
    if (
      used &&
      typeof e.id === "string" &&
      e.id &&
      !used.has(e.id) &&
      !(typeof e.group === "string" && usedGroups.has(e.group))
    ) {
      fail(
        typeof e.group === "string"
          ? `${label} covers no difference in this run, and nor does any entry of its group "${e.group}" (stale); remove the group`
          : `${label} covers no difference in this run (stale); remove it`,
      );
    }
  }

  return failures;
}

/**
 * Every divergence names what it excuses (P3-F1; diff/scenario.ts
 * `Excuse`, `Bound`): without it an entry is a wildcard over its class
 * (scenario, stream, kind, step, op, path prefix), excusing any number of
 * records with any payload.
 *
 * - A hand scenario's entry has an `op` and a non-empty `excuses` list, and
 *   no `bound`. Each excuse has a positive integer `count`; a missing or
 *   extra entry's excuses each name a `record` (and nothing else); a changed
 *   entry's each name the full `path` (inside the entry's `path`, if it has
 *   one) and `from` and/or `to`. No two excuses of an entry name the same
 *   record (one excuse, a higher count).
 * - A fuzz entry has a `bound` and no `excuses` (`checkBound`), except a
 *   plugin-counter entry (`counterFollows`) or history-record entry
 *   (`snapshotFollows`), which has neither.
 *
 * `uses` counts, per `<id>\t<index>`, the records each excuse excused in
 * the run (null when not known). Each excuse of an entry the run used must
 * have excused exactly `count` records: `explain` never lets it excuse more
 * (a further copy is unexplained), and fewer means it names a record that
 * no longer differs, or no longer that often (stale).
 */
export function checkExcuses(
  conformanceRoot: string,
  uses: Map<string, number> | null,
): string[] {
  const failures: string[] = [];
  let entries: unknown;
  try {
    entries = readJson(join(conformanceRoot, "diff/divergences.json"));
  } catch {
    return ["diff/divergences.json: missing or not JSON"];
  }
  if (!Array.isArray(entries)) {
    return ["diff/divergences.json: must be an array"];
  }
  const used = uses
    ? new Set([...uses.keys()].map((k) => k.split("\t")[0]))
    : null;
  for (const [i, raw] of entries.entries()) {
    const e = (raw ?? {}) as Partial<DivergenceEntry>;
    const label = typeof e.id === "string" && e.id ? e.id : `entry ${i}`;
    const fail = (m: string) =>
      failures.push(`diff/divergences.json: ${label} ${m}`);
    if (e.scenario === FUZZ_SCENARIO) {
      if (e.excuses !== undefined) {
        fail(
          "has excuses, which only a hand scenario's entry may have: a fuzz case's records differ from seed to seed (give a bound)",
        );
      }
      // A plugin-counter entry (`counterFollows`) is bounded by the
      // records other entries explain (`counterExplained`), and has no
      // bound of its own (checkDivergences rejects one).
      // The same for a history-record entry (`snapshotFollows`), bounded by
      // row (ay)'s explained snapshots (`historyFollows`).
      if (e.counterFollows !== true && e.snapshotFollows !== true) {
        for (const m of checkBound(e)) {
          fail(m);
        }
      }
      continue;
    }
    if (e.bound !== undefined) {
      fail(
        "has a bound, which only a fuzz entry may have: a hand scenario's entry names its records (excuses)",
      );
    }
    if (e.op === undefined) {
      fail(
        "needs an op (missing, extra or changed): its excuses name records of one op",
      );
    }
    if (!Array.isArray(e.excuses) || e.excuses.length === 0) {
      fail(
        "needs excuses: the records it excuses, each with a count (without them it excuses any record of its kind in its step)",
      );
      continue;
    }
    const seen = new Set<string>();
    for (const [k, x] of (e.excuses as unknown[]).entries()) {
      const at = `excuse ${k}`;
      if (x === null || typeof x !== "object" || Array.isArray(x)) {
        fail(`${at} must be an object`);
        continue;
      }
      const ex = x as Record<string, unknown>;
      const keys = Object.keys(ex);
      if (!Number.isInteger(ex.count) || (ex.count as number) < 1) {
        fail(`${at} needs a positive integer count`);
      }
      if (e.op === "changed") {
        const extra = keys.filter(
          (key) => !["count", "path", "from", "to"].includes(key),
        );
        if (typeof ex.path !== "string" || extra.length > 0) {
          fail(
            `${at} of a changed entry must have count, path and from and/or to (only)`,
          );
        } else if (!("from" in ex) && !("to" in ex)) {
          fail(`${at} must say from and/or to (the value on each side)`);
        } else if (
          typeof e.path === "string" &&
          ex.path !== e.path &&
          !ex.path.startsWith(`${e.path}.`) &&
          !ex.path.startsWith(`${e.path}[`)
        ) {
          fail(`${at} path ${ex.path} is outside the entry's path ${e.path}`);
        }
      } else if (
        e.op !== undefined &&
        (!("record" in ex) ||
          keys.some((key) => !["count", "record"].includes(key)))
      ) {
        fail(`${at} of a ${e.op} entry must have count and record (only)`);
      }
      const { count: _count, ...fingerprint } = ex;
      const key = canonicalJson(fingerprint as Json);
      if (seen.has(key)) {
        fail(
          `${at} names the same record as an earlier excuse: give one excuse a higher count`,
        );
      }
      seen.add(key);
      if (
        uses &&
        used?.has(e.id as string) &&
        Number.isInteger(ex.count) &&
        (uses.get(`${e.id}\t${k}`) ?? 0) !== ex.count
      ) {
        fail(
          `${at} excused ${uses.get(`${e.id}\t${k}`) ?? 0} record(s) in this run, not its count ${ex.count} (stale: the record no longer differs, or not that often); narrow it`,
        );
      }
    }
  }

  return failures;
}

/** The `$like` classes a fuzz entry's bound may name. */
const BOUND_LIKES = Object.keys(LIKE);

/** The `$text` classes a fuzz entry's bound may name. */
const BOUND_TEXTS = Object.keys(TEXT);
const BOUND_PAIRS = Object.keys(PAIR);

/**
 * A fuzz entry's `bound` (diff/scenario.ts `Bound`): `{ match }`, a
 * non-empty list of distinct patterns, each naming only known `$like`
 * classes. A changed entry's patterns are `{ path, from, to }`, or
 * `{ path, from, to, record }` with `record` an object pattern of 1.35's
 * whole record, with the path inside the entry's own `path`; a missing or
 * extra entry's are records (objects).
 */
function checkBound(e: Partial<DivergenceEntry>): string[] {
  const out: string[] = [];
  const b = e.bound as { match?: unknown } | undefined;
  if (
    b === undefined ||
    b === null ||
    typeof b !== "object" ||
    Object.keys(b).join() !== "match" ||
    !Array.isArray(b.match) ||
    b.match.length === 0
  ) {
    return [
      "needs a bound: { match: [patterns] }, the payloads it excuses (without it it excuses any record of its kind)",
    ];
  }
  const likes = (v: unknown): string[] => {
    if (Array.isArray(v)) {
      return v.flatMap(likes);
    }
    if (v !== null && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (Object.keys(o).length === 1 && "$like" in o) {
        return [String(o.$like)];
      }

      return Object.values(o).flatMap(likes);
    }

    return [];
  };
  // `{ "$text": name }` reads a console argument's wording, kept only for a
  // missing or extra console record (diff/compare.ts `Difference.raw`).
  const texts = (v: unknown): string[] => {
    if (Array.isArray(v)) {
      return v.flatMap(texts);
    }
    if (v !== null && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (Object.keys(o).length === 1 && "$text" in o) {
        return [String(o.$text)];
      }

      return Object.values(o).flatMap(texts);
    }

    return [];
  };
  // `{ "$lt": "from" }` is read only as a changed pattern's `to`.
  const lts = (v: unknown): number => {
    if (Array.isArray(v)) {
      return v.reduce((n: number, x) => n + lts(x), 0);
    }
    if (v !== null && typeof v === "object") {
      const o = v as Record<string, unknown>;

      return (
        ("$lt" in o ? 1 : 0) +
        Object.values(o).reduce((n: number, x) => n + lts(x), 0)
      );
    }

    return 0;
  };
  const seen = new Set<string>();
  for (const [k, p] of b.match.entries()) {
    const at = `bound pattern ${k}`;
    const to = (p as Record<string, unknown> | null)?.to as Json | undefined;
    const lower =
      e.op === "changed" &&
      p !== null &&
      typeof p === "object" &&
      !Array.isArray(p) &&
      isLower(to);
    if (lts(p) !== (lower ? 1 : 0)) {
      out.push(
        `${at} uses $lt other than as a changed pattern's to: { "$lt": "from" }`,
      );
    }
    for (const name of likes(p).filter((n) => !BOUND_LIKES.includes(n))) {
      out.push(`${at} names an unknown $like "${name}"`);
    }
    const named = texts(p);
    for (const name of named.filter((n) => !BOUND_TEXTS.includes(n))) {
      out.push(`${at} names an unknown $text "${name}"`);
    }
    if (named.length > 0 && (e.stream !== "console" || e.op === "changed")) {
      out.push(
        `${at} uses $text, which only a missing or extra console entry's pattern may (only those records keep their wording)`,
      );
    }
    if (p === null || typeof p !== "object" || Array.isArray(p)) {
      out.push(`${at} must be an object`);
    } else if (e.op === "changed") {
      const q = p as Record<string, unknown>;
      const keys = Object.keys(q).sort().join();
      if (keys === "pair,path") {
        if (typeof q.path !== "string" || typeof q.pair !== "string") {
          out.push(`${at} of a changed entry's { path, pair } needs strings`);
        } else if (!BOUND_PAIRS.includes(q.pair)) {
          out.push(`${at} names an unknown pair "${q.pair}"`);
        }
      } else if (
        (keys !== "from,path,to" && keys !== "from,path,record,to") ||
        typeof q.path !== "string" ||
        (keys === "from,path,record,to" &&
          (q.record === null ||
            typeof q.record !== "object" ||
            Array.isArray(q.record)))
      ) {
        out.push(
          `${at} of a changed entry must be { path, from, to } or { path, from, to, record } (record an object)`,
        );
      } else if (
        typeof e.path === "string" &&
        q.path !== e.path &&
        !q.path.startsWith(`${e.path}.`) &&
        !q.path.startsWith(`${e.path}[`)
      ) {
        out.push(`${at} path ${q.path} is outside the entry's path ${e.path}`);
      }
    }
    const key = canonicalJson(p as Json);
    if (seen.has(key)) {
      out.push(`${at} repeats an earlier pattern`);
    }
    seen.add(key);
  }

  return out;
}

/** The plugin hooks, read from diff/hooks.ts (the list the recorder installs). */
export function pluginHooks(conformanceRoot: string): string[] {
  const text = readFileSync(join(conformanceRoot, "diff/hooks.ts"), "utf8");
  const block = text.match(/PLUGIN_HOOKS = \[([\s\S]*?)\] as const/);

  return block
    ? [...(block[1] as string).matchAll(/"(on\w+)"/g)].map(
        (m) => m[1] as string,
      )
    : [];
}

/**
 * Every plugin hook fires somewhere in the differential run (a scenario or
 * the fuzzer), or is listed in diff/unfired-hooks.json with a reason and the
 * layer that will fire it. A listed hook that fired is stale.
 */
export function checkHooksFired(
  conformanceRoot: string,
  fired: Set<string>,
): string[] {
  const failures: string[] = [];
  const hooks = pluginHooks(conformanceRoot);
  if (hooks.length === 0) {
    return ["diff/hooks.ts: cannot read PLUGIN_HOOKS"];
  }
  const unfired = readJson<
    Record<string, { reason?: unknown; layer?: unknown }>
  >(join(conformanceRoot, "diff/unfired-hooks.json"));
  for (const hook of hooks) {
    const listed = unfired[hook];
    if (fired.has(hook)) {
      if (listed) {
        failures.push(
          `diff/unfired-hooks.json lists ${hook}, which fired; remove it`,
        );
      }
    } else if (!listed) {
      failures.push(
        `${hook} never fired in a differential scenario or the fuzzer; add a scenario or list it in diff/unfired-hooks.json`,
      );
    } else if (
      typeof listed.reason !== "string" ||
      listed.reason.trim().length < 10 ||
      typeof listed.layer !== "string" ||
      !LAYER.test(listed.layer)
    ) {
      failures.push(
        `diff/unfired-hooks.json: ${hook} needs a reason and a layer`,
      );
    }
  }
  for (const hook of Object.keys(unfired)) {
    if (!hooks.includes(hook)) {
      failures.push(
        `diff/unfired-hooks.json names ${hook}, which is not a hook`,
      );
    }
  }

  return failures;
}

/**
 * The fuzzer ran, at least FUZZ_FLOOR cases, and (when `v2Expected`: v2 has
 * built a layer, `current` in layers.rules.json is not null) at least
 * FUZZ_V2_FLOOR of them were compared on v2 as well. A fuzz run that v2 sits
 * out of proves nothing about 2.0, and a missing count counts as zero.
 */
/** One fuzz run's line in fuzz.jsonl (diff/scenario.ts `logFuzz`). */
export interface FuzzRun {
  seed: number;
  runs: number;
  /** Discarded cases, `runawayAfterStop` included. */
  runaway?: number;
  /**
   * Of `runaway`, cases discarded after an `ends` stop (diff/scenario.ts
   * `tallyCase`; Jason, 2026-11-02: "Discard after the stop"): an engine
   * under test ran away, or (`runawayAfterStopAtWait`) v2 alone was live at
   * the shared wait's cap (Jason, 2026-11-08: "Use 'Discard after the stop' (Recommended)"). `afterStopBy` names the
   * stopping entries.
   */
  runawayAfterStop?: number;
  runawayAfterStopAtWait?: number;
  afterStopBy?: Record<string, number>;
  /**
   * Discarded cases whose reference never settles (its batches outlived the
   * shared wait's cap; diff/scenario.ts `neverSettles`), not in `runaway`.
   */
  neverSettles?: number;
  v2?: number;
  /** Compared cases an `ends` divergence stopped. */
  ended?: number;
  /** The sum of the steps they stopped at. */
  endedSteps?: number;
  /** How many of them stopped at step 0. */
  endedAtStep0?: number;
}

/**
 * The census's line for one fuzz run: how many cases were compared, on v2,
 * and how many an `ends` divergence stopped and where (the mean step, and
 * how many at step 0), so a stop that comes too early is visible, and how
 * many cases were discarded after a stop (an engine under test ran away
 * once an `ends` divergence had ended the comparison). It reports; the
 * floors and the runaway limit (`checkFuzzRuns`) are unchanged.
 */
export function describeFuzzRun(r: FuzzRun): string {
  const ended = r.ended ?? 0;
  const where =
    ended === 0
      ? ""
      : ` (at step ${((r.endedSteps ?? 0) / ended).toFixed(1)} on average; ${r.endedAtStep0 ?? 0} at step 0)`;

  const afterStop = r.runawayAfterStop ?? 0;
  const by = Object.entries(r.afterStopBy ?? {})
    .map(([id, n]) => `${id} ×${n}`)
    .join(", ");
  const discarded =
    afterStop === 0
      ? ""
      : `; ${afterStop} discarded after a stop (an engine under test ran away, or v2 alone was live at the shared wait's cap (${r.runawayAfterStopAtWait ?? 0} of them; Jason, 2026-11-08: "Use 'Discard after the stop' (Recommended)"), once an \`ends\` divergence had ended the comparison; counted toward the runaway limit${by ? `; stopped by ${by}` : ""})`;

  return `${r.runs} cases compared (seed ${r.seed}), ${r.v2 ?? 0} of them on v2 too, ${ended} ended early by an \`ends\` divergence${where}${discarded}`;
}

/**
 * The census's own line for the cases discarded because the reference never
 * settles (Jason, 2026-11-07: "Discard, own count (Recommended)"): how many
 * per seed, against that seed's cap, max(1% of its cases, 5) (`maxNeverSettles`;
 * Jason, 2026-11-07: "Cap at 1% of cases, min 3 (Recommended)"; the floor, Jason, 2026-11-12: "Raise the floor to 5 (Recommended)"). Never part of the runaway count.
 */
export function describeNeverSettles(runs: FuzzRun[]): string {
  return `discarded because 1.35's batches never settle (still live at the shared wait's 5 s cap at a settle step, Jason, 2026-11-07: "One shared wait (Recommended)"; at most max(1% of the seed's cases, 5), not counted as runaways): ${runs.map((r) => `seed ${r.seed}: ${r.neverSettles ?? 0} of at most ${maxNeverSettles(r.runs + (r.runaway ?? 0) + (r.neverSettles ?? 0))}`).join("; ")}`;
}

export function checkFuzzRuns(runs: FuzzRun[], v2Expected: boolean): string[] {
  if (runs.length === 0) {
    return ["conformance:diff: the fuzzer reported no runs"];
  }
  const out: string[] = [];
  for (const r of runs) {
    // `runs` is the compared count; runaways were generated but discarded.
    if (!(r.runs >= FUZZ_FLOOR)) {
      out.push(
        `conformance:diff: the fuzzer compared ${r.runs} cases (seed ${r.seed}); the floor is ${FUZZ_FLOOR}`,
      );
    }
    const runaway = r.runaway ?? 0;
    const neverSettles = r.neverSettles ?? 0;
    const cap = maxRunaways(r.runs + runaway + neverSettles);
    if (runaway > cap) {
      out.push(
        `conformance:diff: ${runaway} runaway fuzz cases (seed ${r.seed}); at most ${cap} allowed (max(1% of cases, 2))`,
      );
    }
    const neverCap = maxNeverSettles(r.runs + runaway + neverSettles);
    if (neverSettles > neverCap) {
      out.push(
        `conformance:diff: ${neverSettles} fuzz cases whose reference never settles (seed ${r.seed}); at most ${neverCap} allowed (max(1% of cases, 5); Jason, 2026-11-12: "Raise the floor to 5 (Recommended)")`,
      );
    }
    if (v2Expected && !(r.v2 !== undefined && r.v2 >= FUZZ_V2_FLOOR)) {
      out.push(
        `conformance:diff: the fuzzer compared ${r.v2 ?? 0} cases on v2 (seed ${r.seed}); the floor is ${FUZZ_V2_FLOOR} while v2 runs anything`,
      );
    }
  }

  return out;
}

/**
 * The core-next surface gate's report (contracts/lib/next-surface.ts) for the
 * census output: the entries core-next does not ship yet, the 1.35 names
 * waiting on an unbuilt layer, and signature drift, which is reported, not
 * failed. The gate itself is contracts/api-surface-next.test.ts.
 */
export function nextSurfaceReport(repoRoot: string): string[] {
  const result = gateBuiltNext(repoRoot);
  if (!result) {
    return ["core-next surface: packages/core-next/dist is missing (build it)"];
  }
  const perLayer = new Map<string, number>();
  for (const u of result.unbuilt) {
    perLayer.set(u.layer, (perLayer.get(u.layer) ?? 0) + 1);
  }
  const counts = [...perLayer]
    .sort(([a], [b]) => layerIndex(a as Layer) - layerIndex(b as Layer))
    .map(([layer, n]) => `${layer} ${n}`)
    .join(", ");

  return [
    `core-next surface: entries not shipped yet: ${result.unshipped.join(", ") || "none"}`,
    `core-next surface: 1.35 names missing at unbuilt layers: ${result.unbuilt.length}${counts ? ` (${counts})` : ""}`,
    ...(result.failures.length > 0
      ? [
          `core-next surface: ${result.failures.length} gate failure(s), see contracts/api-surface-next.test.ts`,
        ]
      : []),
    `core-next signature drift (reported, not failed): ${result.drift.length}`,
    ...result.drift.map((d) => `  - ${describeDrift(d)}`),
  ];
}
