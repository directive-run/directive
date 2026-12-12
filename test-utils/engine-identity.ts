/**
 * Which engine a downstream test actually ran on.
 *
 * Under DIRECTIVE_ENGINE=v2 every `@directive-run/core` entry must be
 * core-next's own module (vitest.engine.ts), and so must the core that
 * `@directive-run/query` sees. A path that bypasses the aliases, such as a
 * native `require` (vitest.config.ts workspaceRequiresThroughVite), loads a
 * package's `dist/` or core's 1.35 files instead, and the suite tests the
 * wrong engine while it stays green. This returns each such problem; empty
 * means the run is on core-next. Unset means v2, the default (vitest.engine.ts).
 *
 * Call it last in a test file, after the code under test has loaded what it
 * loads: it inspects every module the worker has loaded, through vite and
 * through Node's own `require`.
 */

import { createRequire } from "node:module";
import { join, resolve, sep } from "node:path";
import { v2Entries } from "../packages/conformance/lib/core-entries.js";

// __dirname, not import.meta.url: under happy-dom that is not a file URL.
const root = resolve(__dirname, "..");
const packages = join(root, "packages") + sep;
const nextDir = join(packages, "core-next") + sep;

type Module = Record<string, unknown>;

/** Files the worker has loaded: through vite, and through Node's require. */
function loadedFiles(): string[] {
  const worker = (globalThis as Record<string, unknown>).__vitest_worker__ as
    | { moduleCache?: Map<string, unknown> }
    | undefined;
  if (!worker?.moduleCache) {
    throw new Error(
      "engine identity: vitest's module cache is not reachable; update test-utils/engine-identity.ts",
    );
  }
  const viaVite = [...worker.moduleCache.keys()].map((k) =>
    k.replace(/^mock:/, ""),
  );
  const viaNode = Object.keys(createRequire(__filename).cache);

  return [...viaVite, ...viaNode.map((f) => `require:${f}`)];
}

export async function engineIdentityProblems(
  engine = process.env.DIRECTIVE_ENGINE ?? "v2",
): Promise<string[]> {
  if (engine !== "v2") {
    return [];
  }
  const problems: string[] = [];

  for (const entry of v2Entries(root)) {
    if (!entry.file.startsWith(nextDir)) {
      problems.push(`${entry.specifier} maps to ${entry.file}`);
      continue;
    }
    const viaSuite = (await import(
      /* @vite-ignore */ entry.specifier
    )) as Module;
    const atFile = (await import(/* @vite-ignore */ entry.file)) as Module;
    const keys = Object.keys(atFile);
    if (keys.length === 0) {
      problems.push(`${entry.file} exports nothing`);
    }
    for (const key of keys) {
      if (viaSuite[key] !== atFile[key]) {
        problems.push(`${entry.specifier}.${key} is not core-next's`);
      }
    }
  }

  // Query's source, through the aliases; its own core import must then be
  // core-next, which the file scan below proves (no 1.35 file is loaded).
  await import(/* @vite-ignore */ "@directive-run/query");
  const files = loadedFiles();
  if (!files.includes(join(packages, "query/src/index.ts"))) {
    problems.push("@directive-run/query did not load from packages/query/src");
  }
  for (const file of files) {
    const path = file.replace(/^require:/, "");
    if (!path.startsWith(packages)) {
      continue;
    }
    const rel = path.slice(packages.length);
    if (rel.startsWith(`core${sep}`)) {
      problems.push(`loaded 1.35's ${rel} (${file})`);
    } else if (/^[^/]+\/dist\//.test(rel)) {
      problems.push(`loaded a build instead of source: ${file}`);
    }
  }

  return problems;
}
