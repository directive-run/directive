/**
 * One suite, several engines.
 *
 * Every project runs the same ported tests; only the module `@directive-run/core`
 * resolves to differs:
 *
 * - `conformance:v1`    — the published 1.35.0 package (npm alias
 *   `directive-v1`). The reference: whatever it does is the contract.
 * - `conformance:local` — the workspace's core source. Proves the port is
 *   faithful (it must agree with v1) and keeps 1.x honest while it still ships.
 * - `conformance:v2`    — core-next, running `v2/tests`: the same ports
 *   after the 2.0 codemod (`gen:v2`; check-expects holds them to `tests/`),
 *   with `@directive-run/core[/sub]` aliased straight to core-next's files and
 *   nothing in between, so a feature a test uses is one it configures. The
 *   layer gate skips what core-next has not built yet: tests above
 *   layers.rules.json `current`, and internals files.
 * - `conformance:v2:dist` — the same, against core-next's built `dist/` (what
 *   ships: mangled internal members, the dev check folded at each use). Its
 *   `:prod` project sets NODE_ENV=production, which is how the built dev check
 *   reads production; a `#is-development` mock has nothing to reach there.
 *
 * Tests that mock `#is-development` to exercise production branches run in
 * separate `:prod` projects. Against source the mock does the work; against a
 * built package there is nothing to mock, so v1's `:prod` project resolves the
 * package's `production` build instead, where the flag is the constant `false`.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import {
  coreEntries,
  defaultRepoRoot,
  v1Entries,
  v2DistEntries,
  v2Entries,
  v2FeatureEntries,
} from "./lib/core-entries.js";

const here = dirname(fileURLToPath(import.meta.url));
const coreRoot = join(defaultRepoRoot, "packages/core");
const nextRoot = join(defaultRepoRoot, "packages/core-next");

/** Test files under `dir` that flip the dev flag by mocking `#is-development`. */
function prodFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const full = join(at, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (
        name.endsWith(".test.ts") &&
        readFileSync(full, "utf8").includes('vi.mock("#is-development"')
      ) {
        out.push(relative(here, full));
      }
    }
  };
  walk(join(here, dir));

  return out.sort();
}

const PROD = prodFiles("tests");
const TESTS = ["tests/**/*.test.ts"];
/** The ports through the 2.0 codemod (v2/tests), which the v2 projects run. */
const V2_PROD = prodFiles("v2/tests");
const V2_TESTS = ["v2/tests/**/*.test.ts"];
/** Runs in every engine project: proves the project tests what it claims. */
const SELF = ["self/**/*.test.ts"];

type Alias = Array<{ find: RegExp; replacement: string }>;

function exact(specifier: string): RegExp {
  return new RegExp(`^${specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

/** `@directive-run/core[/sub]` → the published 1.35 build for `condition`. */
function v1Alias(condition: "development" | "production"): Alias {
  const entries = v1Entries(condition);

  return [
    ...entries
      .filter((e) => e.subpath !== ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
    ...entries
      .filter((e) => e.subpath === ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
  ];
}

/** `@directive-run/core[/sub]` → the workspace's core source. */
function localAlias(): Alias {
  const entries = coreEntries();

  return [
    // A test's `vi.mock("#is-development")` resolves from this package, which
    // has no such import. Point it at the file core's own import resolves to,
    // so the mock and core agree on the module id.
    {
      find: exact("#is-development"),
      replacement: join(coreRoot, "src/dev-true.ts"),
    },
    ...entries
      .filter((e) => e.subpath !== ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
    ...entries
      .filter((e) => e.subpath === ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
  ];
}

/**
 * `@directive-run/core[/sub]` → core-next's source (lib/core-entries.ts
 * v2Entries), and each of core-next's feature entries (`/history`, `/batch`,
 * …, v2FeatureEntries) → its own source file. Straight to the engine: no
 * module in between.
 */
function v2Alias(): Alias {
  return [
    // As for local: the mock and core-next's own import must agree on the id.
    {
      find: exact("#is-development"),
      replacement: join(nextRoot, "src/dev-true.ts"),
    },
    ...[...v2FeatureEntries(), ...v2Entries()]
      .filter((e) => e.subpath !== ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
    ...v2Entries()
      .filter((e) => e.subpath === ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
  ];
}

/**
 * `@directive-run/core[/sub]` → core-next's built dist for `condition`
 * (lib/core-entries.ts v2DistEntries and v2FeatureEntries), the same build
 * v1Alias picks of 1.35.
 */
function v2DistAlias(condition: "development" | "production"): Alias {
  const entries = [
    ...v2FeatureEntries(undefined, { condition }),
    ...v2DistEntries(undefined, condition),
  ];

  return [
    // Nothing in dist imports it (the build writes the check out), but a
    // test's `vi.mock("#is-development")` still has to resolve.
    {
      find: exact("#is-development"),
      replacement: join(nextRoot, "src/dev-true.ts"),
    },
    ...entries
      .filter((e) => e.subpath !== ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
    ...entries
      .filter((e) => e.subpath === ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
  ];
}

function project(
  name: string,
  engine: "v1" | "local" | "v2",
  build: "development" | "production",
  alias: Alias,
  include: string[],
  exclude: string[],
  extraEnv: Record<string, string> = {},
) {
  return {
    resolve: { alias },
    test: {
      name,
      root: here,
      globals: true,
      environment: "node",
      include: [...include, ...SELF],
      exclude,
      // Fails a test layers.json cannot place; skips aheadOfV1 on v1 and,
      // on v2, internals files and tests above `current`.
      setupFiles: ["helpers/layer-gate.ts"],
      env: { DIRECTIVE_ENGINE: engine, DIRECTIVE_BUILD: build, ...extraEnv },
    },
  };
}

export default defineConfig({
  test: {
    projects: [
      project(
        "conformance:v1",
        "v1",
        "development",
        v1Alias("development"),
        TESTS,
        PROD,
      ),
      project(
        "conformance:v1:prod",
        "v1",
        "production",
        v1Alias("production"),
        PROD,
        [],
      ),
      project(
        "conformance:local",
        "local",
        "development",
        localAlias(),
        TESTS,
        PROD,
      ),
      project(
        "conformance:local:prod",
        "local",
        "production",
        localAlias(),
        PROD,
        [],
      ),
      // core-next. The ports through the codemod (v2/tests) and the same
      // setup file, which on v2 skips every test above layers.rules.json
      // `current` and every file in the `internals` category (layers.json)
      // until WHITE-BOX.md triage moves it out. As for local, `:prod` relies
      // on each file's own mock.
      project(
        "conformance:v2",
        "v2",
        "development",
        v2Alias(),
        V2_TESTS,
        V2_PROD,
      ),
      project(
        "conformance:v2:prod",
        "v2",
        "production",
        v2Alias(),
        V2_PROD,
        [],
      ),
      // core-next's built dist, under the same gate.
      project(
        "conformance:v2:dist",
        "v2",
        "development",
        v2DistAlias("development"),
        V2_TESTS,
        V2_PROD,
        { DIRECTIVE_V2_TARGET: "dist" },
      ),
      project(
        "conformance:v2:dist:prod",
        "v2",
        "production",
        v2DistAlias("production"),
        V2_PROD,
        [],
        { DIRECTIVE_V2_TARGET: "dist", NODE_ENV: "production" },
      ),
      // Differential scenarios: each loads both engines by file (diff/engines.ts)
      // and compares their traces, so it needs no core alias.
      {
        test: {
          name: "conformance:diff",
          root: here,
          environment: "node",
          include: ["diff/**/*.test.ts"],
          // The fuzz test (diff/fuzz/fuzz.test.ts) is the long one: on CI's
          // census, seed 24301 took 96 s of the old 120 s on main (L11, three
          // phases, 356 cases), and with L12's plugin phase (425 cases, 1.14x
          // main's local time) it passed 120 s. Its case count is the floor,
          // so the time, not the cases, gives: 240 s leaves about 2x margin.
          // The nightly passes its own --testTimeout, which overrides this.
          testTimeout: 240_000,
          // Transform the published package instead of letting Node load it,
          // so vi.resetModules() gives every run a fresh instance of it too.
          server: {
            deps: {
              inline: [/[\\/]directive-v1[\\/]/, /@directive-run\+core@/],
            },
          },
        },
      },
      {
        test: {
          name: "conformance:checks",
          root: here,
          environment: "node",
          // Tamper tests for the checks, and the frozen 1.35 contracts
          // (contracts/STABILITY.md) with their own tamper cases.
          include: ["scripts/__tests__/**/*.test.ts", "contracts/**/*.test.ts"],
          // Each tamper case copies the repo slice and re-runs the check.
          testTimeout: 120_000,
          // The v2/tests suite generates the whole v2 copy in beforeAll; on
          // CI's loaded census that passed the 10 s default hook timeout.
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
