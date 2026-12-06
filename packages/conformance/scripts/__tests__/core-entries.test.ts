/**
 * v2Entries: every core entry reaches core-next's own file, and the stub
 * fallback is loud once `current` is the final layer.
 *
 * The failure cases run against a throwaway repo (core's tsup config and
 * exports copied, core-next's entry files created empty), so the proof that
 * the check fires never edits the repository.
 */

import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  FINAL_LAYER,
  V2_SOURCE_MOVES,
  coreEntries,
  currentLayer,
  v2Entries,
} from "../../lib/core-entries.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A repo with core's entry config and core-next's real entry files, minus `omit`. */
function fakeRepo(current: string | null, omit: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "core-entries-"));
  temps.push(root);
  mkdirSync(join(root, "packages/core"), { recursive: true });
  for (const name of ["package.json", "tsup.config.ts"]) {
    copyFileSync(
      join(repoRoot, "packages/core", name),
      join(root, "packages/core", name),
    );
  }
  mkdirSync(join(root, "packages/conformance"), { recursive: true });
  writeFileSync(
    join(root, "packages/conformance/layers.rules.json"),
    JSON.stringify({ current }),
  );
  const nextSrc = join(repoRoot, "packages/core-next/src");
  for (const entry of v2Entries(repoRoot)) {
    const rel = relative(nextSrc, entry.file);
    if (!omit.includes(rel)) {
      mkdirSync(dirname(join(root, "packages/core-next/src", rel)), {
        recursive: true,
      });
      writeFileSync(join(root, "packages/core-next/src", rel), "");
    }
  }

  return root;
}

describe("v2Entries", () => {
  it("maps every entry to a core-next file in this repo, none to the stub", () => {
    expect(currentLayer(repoRoot)).toBe(FINAL_LAYER);
    const entries = v2Entries(repoRoot);
    expect(entries.map((e) => e.specifier).sort()).toEqual(
      coreEntries(repoRoot)
        .map((e) => e.specifier)
        .sort(),
    );
    for (const entry of entries) {
      expect(entry.file, entry.specifier).not.toMatch(/\/unbuilt\.ts$/);
    }
    const migration = entries.find(
      (e) => e.specifier === "@directive-run/core/migration",
    );
    expect(migration?.file).toBe(
      join(repoRoot, "packages/core-next/src/migration.ts"),
    );
  });

  it("throws at the final layer when an entry's file is missing", () => {
    const root = fakeRepo(FINAL_LAYER, ["plugins/index.ts"]);
    expect(() => v2Entries(root)).toThrow(
      /@directive-run\/core\/plugins resolves to core-next's src\/unbuilt\.ts/,
    );
  });

  it("falls back to the stub below the final layer", () => {
    const root = fakeRepo("L12", ["plugins/index.ts"]);
    const plugins = v2Entries(root).find(
      (e) => e.specifier === "@directive-run/core/plugins",
    );
    expect(plugins?.file).toBe(join(root, "packages/core-next/src/unbuilt.ts"));
  });

  it("throws when a V2_SOURCE_MOVES row names a missing file", () => {
    const [moved] = Object.values(V2_SOURCE_MOVES);
    const root = fakeRepo("L12", [moved as string]);
    expect(() => v2Entries(root)).toThrow(/V2_SOURCE_MOVES maps .* not exist/);
  });

  it("the complete fake repo resolves at the final layer", () => {
    const root = fakeRepo(FINAL_LAYER, []);
    expect(() => v2Entries(root)).not.toThrow();
  });
});
