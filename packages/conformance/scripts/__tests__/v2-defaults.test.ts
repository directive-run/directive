/**
 * The no-default-features check (lib/v2-defaults.ts) catches an engine that
 * fills a slot by default.
 *
 * It runs on a scratch copy of core-next's built dist, never the workspace's
 * files: the untouched copy passes, and a copy whose entry pre-fills
 * `inspect()` at load time (an engine that installs it on every system)
 * fails, naming the slot. CI builds core-next before the conformance job.
 */

import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultFeatureProblems } from "../../lib/v2-defaults.js";

const dist = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../core-next/dist",
);
let copy: string;

beforeAll(() => {
  copy = mkdtempSync(join(tmpdir(), "conformance-v2-defaults-"));
  cpSync(dist, copy, { recursive: true });
  writeFileSync(join(copy, "package.json"), '{ "type": "module" }\n');
});

afterAll(() => {
  rmSync(copy, { recursive: true, force: true });
});

describe("the no-default-features check (v2 self test)", () => {
  it("passes on an untouched copy of core-next's dist", async () => {
    const core = await import(pathToFileURL(join(copy, "index.js")).href);
    expect(defaultFeatureProblems(core)).toEqual([]);
  });

  it("fails a copy whose createSystem pre-fills inspect() at load time", async () => {
    writeFileSync(
      join(copy, "prefilled.js"),
      [
        'import { createSystem as built } from "./index.js";',
        'import { inspect } from "./inspect.js";',
        'export * from "./index.js";',
        "export const createSystem = (options) =>",
        "  built({ inspect: inspect(), ...options });",
        "",
      ].join("\n"),
    );
    const core = await import(pathToFileURL(join(copy, "prefilled.js")).href);
    const text = defaultFeatureProblems(core).join("\n");
    expect(text).toMatch(
      /single: hasFeature\(system, "inspect"\) is not false/,
    );
    expect(text).toMatch(/namespaced: system\.inspect \(inspect\) is present/);
    expect(text).not.toMatch(/history|trace|observe|meta|dynamic|batch/);
  });
});
