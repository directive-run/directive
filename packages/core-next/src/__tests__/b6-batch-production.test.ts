/**
 * B6-5 in production: an unwrapped enabled resolver `batch:` throws
 * E_FEATURE_MISSING with the code and the slot only, no development text.
 */
import { describe, expect, it, vi } from "vitest";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";

vi.mock("#is-development", () => ({ default: false }));

describe("production: an unwrapped enabled batch", () => {
  it("throws the code and the slot, naming the resolver in `by`", () => {
    const mod = createModule("m", {
      schema: {
        facts: { n: t.number() },
        derivations: {},
        events: {},
        requirements: { FETCH: {} },
      },
      init: (f: any) => {
        f.n = 0;
      },
      resolvers: {
        fetch: {
          requirement: "FETCH",
          batch: { enabled: true, windowMs: 10 },
          resolveBatch: async () => {},
        },
      },
    } as never);
    let error: any;
    try {
      createSystem({ module: mod } as never);
    } catch (e) {
      error = e;
    }
    expect(error.message).toBe(`[Directive] ${FEATURE_MISSING} batch`);
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.feature).toBe("batch");
    expect(error.by).toBe('resolver "fetch"');
  });
});
