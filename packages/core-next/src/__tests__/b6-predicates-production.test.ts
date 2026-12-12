/**
 * B6-7 in production: a data form on a system without predicates() throws
 * E_FEATURE_MISSING with the code and the slot only, no development text.
 */
import { describe, expect, it, vi } from "vitest";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";

vi.mock("#is-development", () => ({ default: false }));

describe("production: a data form without predicates()", () => {
  it.each([
    [
      "constraint",
      { constraints: { c: { when: { n: 1 }, require: { type: "R" } } } },
    ],
    ["effect", { effects: { e: { on: { n: 1 }, run: () => {} } } }],
    ["event", { events: { set: { patch: { $set: { n: 1 } } } } }],
    ["derivation", { derive: { d: { compute: { n: 1 } } } }],
  ])("a %s throws the code and the slot", (_, extra) => {
    const mod = createModule("m", {
      schema: {
        facts: { n: t.number() },
        derivations: { d: t.boolean() },
        events: { set: {} },
        requirements: { R: {} },
      },
      init: (f: any) => {
        f.n = 0;
      },
      ...extra,
    } as never);
    let error: any;
    try {
      createSystem({ module: mod } as never);
    } catch (e) {
      error = e;
    }
    expect(error.message).toBe(`[Directive] ${FEATURE_MISSING} predicates`);
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.feature).toBe("predicates");
    expect(error.by).toBeUndefined();
  });
});
