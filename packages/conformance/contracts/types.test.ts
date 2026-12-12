/**
 * Type contracts (contracts/types/check.ts) compiled against 1.35.0's and the
 * workspace's built declarations, and against core-next's as a third engine;
 * the Aperture lab's files against core-next's; and proof that each one can
 * fail.
 */

import { describe, expect, it } from "vitest";
import { compileAperture, compileTypeContracts } from "./lib/types.js";

/** core-next's SystemInspection with a changed `unmet` signature. */
const readonlyUnmet = (file: string, text: string) =>
  file.endsWith(".d.ts")
    ? text.replace(
        "interface SystemInspection {\n    unmet: RequirementWithId[];",
        "interface SystemInspection {\n    unmet: readonly RequirementWithId[];",
      )
    : text;

/**
 * core-next's interface `name` with `from` replaced by `to`; throws if `from`
 * is not in it.
 */
const inInterface =
  (name: string, from: string, to: string) => (file: string, text: string) => {
    const start = text.indexOf(`interface ${name}<`);
    if (!file.endsWith(".d.ts") || start < 0) {
      return text;
    }
    const at = text.indexOf(from, start);
    if (at < 0 || at > text.indexOf("\n}\n", start)) {
      throw new Error(`${from} is not in ${file}'s ${name}`);
    }

    return text.slice(0, at) + to + text.slice(at + from.length);
  };

/**
 * core-next's DynamicResolverDef (the `def` of `system.resolvers.register`
 * and `.assign`) with `from` replaced by `to`.
 */
const inResolverDef = (from: string, to: string) =>
  inInterface("DynamicResolverDef", from, to);

describe("type contracts", () => {
  it("compile against 1.35.0's and the workspace's built declarations", () => {
    expect(compileTypeContracts()).toBe("");
  });

  it("a renamed hook in the frozen list fails to compile", () => {
    const out = compileTypeContracts((file, text) =>
      file === "frozen.ts"
        ? text.replace('"onFactsBatch"', '"onFactBatch"')
        : text,
    );
    expect(out).toMatch(/check\.ts.*error TS2344/);
  });

  it("a dropped observation kind fails to compile", () => {
    const out = compileTypeContracts((file, text) =>
      file === "frozen.ts" ? text.replace('  "effect.run",\n', "") : text,
    );
    expect(out).toMatch(/check\.ts.*error TS2344/);
  });

  it("a different inspect() shape or SystemLike fails to compile", () => {
    const out = compileTypeContracts((file, text) =>
      file === "check.ts"
        ? text
            .replace(
              "Equal<SystemInspection, SystemInspectionV1>",
              'Equal<SystemInspection, Omit<SystemInspectionV1, "unmet">>',
            )
            .replace(
              "SystemLikeV1[] = [",
              "Array<SystemLikeV1 & { notInV1: true }> = [",
            )
        : text,
    );
    expect(out).toMatch(/error TS2344/);
    expect(out).toMatch(/error TS2322/);
  });

  it("compile against core-next's built declarations (a third engine)", () => {
    expect(compileTypeContracts(undefined, "next")).toBe("");
  });

  it("a changed signature in core-next's declarations fails check.ts", () => {
    const out = compileTypeContracts(undefined, "next", readonlyUnmet);
    expect(out).toMatch(/check\.ts\(\d+,\d+\): error TS2322/);
    expect(out).toMatch(/inspect\(\)\.unmet/);
    // The workspace engine alone (the check before core-next was added)
    // never sees core-next's declarations.
    expect(compileTypeContracts()).toBe("");
  });

  // RFC B5 row F12's allowance (F12Batch) sets only `def.batch` of
  // resolvers.register/assign back to 1.35's type, and only while core-next
  // types it as BatchOption; the rest of the System is still compared.
  it("the F12 allowance does not cover another field of their def", () => {
    const out = compileTypeContracts(
      undefined,
      "next",
      inResolverDef("    timeout?: number;", "    timeout?: string;"),
    );
    expect(out).toMatch(/check\.ts\(\d+,\d+\): error TS2344/);
  });

  // A member other than register/assign: an allowance that loosened every
  // resolvers member (e.g. to `any`) would let this through.
  it("the F12 allowance does not cover another resolvers member", () => {
    const out = compileTypeContracts(
      undefined,
      "next",
      inInterface(
        "ResolversControl",
        "    listDynamic(): string[];",
        "    listDynamic(): number[];",
      ),
    );
    expect(out).toMatch(/check\.ts\(\d+,\d+\): error TS2344/);
  });

  it("the F12 allowance holds only while def.batch is BatchOption", () => {
    const out = compileTypeContracts(
      undefined,
      "next",
      inResolverDef("    batch?: BatchOption;", "    batch?: string;"),
    );
    expect(out).toMatch(/check\.ts\(\d+,\d+\): error TS2344/);
  });

  it("the Aperture lab's three files compile against core-next's declarations", () => {
    expect(compileAperture()).toBe("");
  });

  it("a type the lab imports, gone from core-next, fails the Aperture check", () => {
    // The bundler's alias for SourcePublish moves as exports are added
    // (`as as`, then `at as`), so match any alias, and fail if none matched:
    // an edit that changes nothing would pass for the wrong reason.
    let edited = false;
    const out = compileAperture((file, text) => {
      if (file !== "index.d.ts") {
        return text;
      }
      const next = text.replace(/\b[\w$]+ as SourcePublish, /, "");
      edited = next !== text;

      return next;
    });
    expect(edited).toBe(true);
    expect(out).toMatch(/scene\.ts\(\d+,\d+\): error TS\d+: .*SourcePublish/);
  });
});
