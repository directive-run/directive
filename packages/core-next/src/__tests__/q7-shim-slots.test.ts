/**
 * Temporary (RFC Q7): delete with scripts/v2-test-features/ before the beta
 * tag.
 *
 * B6-8 review: the v2 test shim names every feature slot. Its `Every`
 * (types.d.ts) types the downstream test systems; one slot short, an
 * adapter test that passes such a system where core-next annotates
 * `SingleModuleSystem<S>` (every slot) fails `typecheck:v2` (B6-8 left out
 * `dynamic`: svelte, solid and lit went red). Its `withEveryFeature`
 * (index.ts) adds each slot 1.35 has on; history and trace are translated
 * there instead (B6-3, B6-4). The compiler checks `SLOTS` against
 * `FeatureMembers`, so a new slot fails here until the shim has it.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { FeatureName } from "../types/features.js";

const SLOTS = {
  meta: true,
  inspect: true,
  observe: true,
  history: true,
  trace: true,
  distributable: true,
  dynamic: true,
} as const satisfies Record<FeatureName, true>;
/** Off by default in 1.35: the shim translates them, it does not add them. */
const TRANSLATED = new Set(["history", "trace"]);
/** Added by the shim but with no system member, so not in `FeatureMembers` (B6-7). */
const MEMBERLESS = ["predicates"];

const shim = (file: string): string =>
  readFileSync(
    fileURLToPath(
      new URL(`../../../../scripts/v2-test-features/${file}`, import.meta.url),
    ),
    "utf8",
  );

describe("Q7 shim: every feature slot", () => {
  it("types.d.ts's Every is exactly the slots", () => {
    const union = /type Every =([^;]*);/.exec(shim("types.d.ts"))?.[1] ?? "";
    const names = [...union.matchAll(/"(\w+)"/g)].map((m) => m[1]);

    expect(names.sort()).toEqual(Object.keys(SLOTS).sort());
  });

  it("index.ts's withEveryFeature adds every slot it does not translate", () => {
    const body =
      /const all\b[\s\S]*?= \{([^}]*)\}/.exec(shim("index.ts"))?.[1] ?? "";
    const added = body
      .split(",")
      .map((entry) => entry.split(":")[0]!.trim())
      .filter(Boolean);

    expect(added.sort()).toEqual(
      [
        ...Object.keys(SLOTS).filter((slot) => !TRANSLATED.has(slot)),
        ...MEMBERLESS,
      ].sort(),
    );
  });
});
