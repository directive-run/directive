/**
 * Where `@directive-run/core` resolves in a workspace test run.
 *
 * `@directive-run/core` is the 2.0 engine (packages/core-next). This points
 * its entries, its opt-in feature subpaths and the `#is-development` flag at
 * core-next's source, exactly as the conformance package's `v2` project
 * does, so a test sees the engine its package ships against, with no part
 * added that the test did not import. The 1.35 source is the private
 * `@directive-run/core-v1` (packages/core): only its own tests and the
 * conformance oracle read it (coreV1OwnTests below). Shared by the root
 * config and by `cli` and `scaffold`, which have their own, so a run from a
 * package and a run from the root agree.
 */

import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  coreEntries,
  v2Entries,
} from "./packages/conformance/lib/core-entries.js";

const root = fileURLToPath(new URL(".", import.meta.url));

export type EngineAlias = Array<{ find: RegExp; replacement: string }>;

function exact(specifier: string): RegExp {
  return new RegExp(`^${specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

export function engineAlias(): EngineAlias {
  const entries = v2Entries(root);

  return [
    {
      find: exact("#is-development"),
      replacement: join(root, "packages/core-next/src/dev-true.ts"),
    },
    // B6-1: `inspect` and `distributable` are core-next feature imports with
    // no 1.35 subpath, so the v1-derived entries below cannot supply them.
    {
      find: exact("@directive-run/core/inspect"),
      replacement: join(root, "packages/core-next/src/inspect.ts"),
    },
    {
      find: exact("@directive-run/core/distributable"),
      replacement: join(root, "packages/core-next/src/distributable.ts"),
    },
    // B6-2: likewise `meta` and `observe`.
    {
      find: exact("@directive-run/core/meta"),
      replacement: join(root, "packages/core-next/src/meta.ts"),
    },
    {
      find: exact("@directive-run/core/observe"),
      replacement: join(root, "packages/core-next/src/observe.ts"),
    },
    // B6-3: likewise `history`.
    {
      find: exact("@directive-run/core/history"),
      replacement: join(root, "packages/core-next/src/history.ts"),
    },
    // B6-4: likewise `trace`.
    {
      find: exact("@directive-run/core/trace"),
      replacement: join(root, "packages/core-next/src/trace.ts"),
    },
    // B6-5: likewise `batch`.
    {
      find: exact("@directive-run/core/batch"),
      replacement: join(root, "packages/core-next/src/batch.ts"),
    },
    // B6-6: likewise `source`.
    {
      find: exact("@directive-run/core/source"),
      replacement: join(root, "packages/core-next/src/source.ts"),
    },
    // B6-7: likewise `predicates`.
    {
      find: exact("@directive-run/core/predicates"),
      replacement: join(root, "packages/core-next/src/predicates.ts"),
    },
    // B6-8: likewise `dynamic`.
    {
      find: exact("@directive-run/core/dynamic"),
      replacement: join(root, "packages/core-next/src/dynamic.ts"),
    },
    // Subpaths first: the bare name is anchored, but order keeps it obvious.
    ...entries
      .filter((e) => e.subpath !== ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
    ...entries
      .filter((e) => e.subpath === ".")
      .map((e) => ({ find: exact(e.specifier), replacement: e.file })),
  ];
}

const coreV1Dir = join(root, "packages/core") + sep;

/**
 * core-v1's own tests load the 1.35 source they test.
 *
 * packages/core is the private `@directive-run/core-v1`, and its one
 * black-box test (src/core/__tests__/mutants-derivations.test.ts) imports
 * `@directive-run/core` by name. With engineAlias() alone that name is
 * core-next. For an importer under packages/core only, each core entry is
 * swapped back to core-v1's own source file for the same specifier, and
 * `#is-development` to core-v1's flag. Vite applies `resolve.alias` before
 * plugins, so the specifier arrives here as core-next's file, and the swap
 * is keyed on it. No other importer is touched.
 */
export function coreV1OwnTests(): {
  name: string;
  enforce: "pre";
  resolveId(source: string, importer?: string): string | undefined;
} {
  const own = new Map(coreEntries(root).map((e) => [e.specifier, e.file]));
  const swap = new Map<string, string>([
    [
      join(root, "packages/core-next/src/dev-true.ts"),
      join(coreV1Dir, "src/dev-true.ts"),
    ],
  ]);
  for (const entry of v2Entries(root)) {
    const file = own.get(entry.specifier);
    if (!file) {
      throw new Error(`core-v1 has no source for ${entry.specifier}`);
    }
    swap.set(entry.file, file);
  }

  return {
    name: "directive:core-v1-own-tests",
    enforce: "pre",
    resolveId(source, importer) {
      return importer?.startsWith(coreV1Dir) ? swap.get(source) : undefined;
    },
  };
}
