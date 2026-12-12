/**
 * Which core engine a downstream suite runs on.
 *
 * `@directive-run/core` is the 2.0 engine (packages/core-next), so v2 is the
 * default: unset means v2, and this module writes that back to
 * `process.env.DIRECTIVE_ENGINE` so test files that read it, and the workers
 * that inherit it, agree with the config. v2 points `@directive-run/core`'s
 * entries, and the `#is-development` flag, at core-next's source, exactly as
 * the conformance package's `v2` project does. `v1` is refused: the 1.35
 * source is the private `@directive-run/core-v1`, which only the conformance
 * oracle reads, and 1.x downstream suites run on release/1.x. Shared by the
 * root config and by `cli` and `scaffold`, which have their own, so a run
 * from a package and a run from the root agree.
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { v2Entries } from "./packages/conformance/lib/core-entries.js";

const root = fileURLToPath(new URL(".", import.meta.url));

process.env.DIRECTIVE_ENGINE ??= "v2";

export type EngineAlias = Array<{ find: RegExp; replacement: string }>;

function exact(specifier: string): RegExp {
  return new RegExp(`^${specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

export function engineAlias(
  engine = process.env.DIRECTIVE_ENGINE,
): EngineAlias {
  if (engine !== "v2") {
    throw new Error(
      `DIRECTIVE_ENGINE must be "v2" (the default), got "${engine}": @directive-run/core is the 2.0 engine; 1.x downstream suites run on release/1.x`,
    );
  }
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

/** A test file: one under `__tests__`, or named `*.test.*` / `*.spec.*`. */
const TEST_FILE = /(?:[\\/]__tests__[\\/]|\.(?:test|spec)\.[cm]?[jt]sx?$)/;

/**
 * The library files whose module definitions the bridge wraps (owner,
 * 2026-12-06: "Bridge now, wrap at split (Recommended)"): packages/query and
 * packages/sources (source, or the built dist an adapter's test loads),
 * until they wrap them themselves at the package split.
 */
const BRIDGED_LIBRARY =
  /[\\/]packages[\\/](?:query|sources)[\\/](?:src|dist)[\\/]/;

/**
 * Temporary (RFC Q7): delete before the beta tag; downstream tests move to
 * the codemod's output.
 *
 * On v2, a test file's `@directive-run/core` and `/testing` resolve to
 * `scripts/v2-test-features/`, whose `createSystem` and
 * `createTestSystem` add every opt-in feature the caller did not pass, so the
 * unchanged 1.35 suites run. Library code keeps plain core-next: a library
 * path that needs a feature on a system it builds itself still fails. The
 * alias above has already turned the specifier into core-next's file when
 * this runs (Vite applies `resolve.alias` before plugins), so it matches
 * that file and the importer. The library files of packages/query and
 * packages/sources get `library.ts` for the root entry instead: core-next
 * with `createModule` wrapping their definitions (owner, 2026-12-06). v2 is
 * the default (see engineAlias).
 */
export function engineTestFeatures(
  engine = process.env.DIRECTIVE_ENGINE,
): Array<{
  name: string;
  enforce: "pre";
  resolveId(source: string, importer?: string): string | undefined;
}> {
  if (engine !== "v2") {
    return [];
  }
  const rootFile = v2Entries(root).find((e) => e.subpath === ".")?.file;
  const swap = new Map(
    v2Entries(root)
      .filter((e) => e.subpath === "." || e.subpath === "./testing")
      .map((e) => [
        e.file,
        join(
          root,
          e.subpath === "."
            ? "scripts/v2-test-features/index.ts"
            : "scripts/v2-test-features/testing.ts",
        ),
      ]),
  );

  return [
    {
      name: "directive:v2-test-features",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer) {
          return undefined;
        }
        if (TEST_FILE.test(importer)) {
          return swap.get(source);
        }

        return BRIDGED_LIBRARY.test(importer) && source === rootFile
          ? join(root, "scripts/v2-test-features/library.ts")
          : undefined;
      },
    },
  ];
}
