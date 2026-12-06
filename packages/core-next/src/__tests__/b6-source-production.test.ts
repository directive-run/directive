/**
 * B6-6 in production: an unwrapped `sources:` entry throws E_FEATURE_MISSING
 * with the code and the slot only, no development text; `by` names the
 * module and the key.
 */
import { describe, expect, it, vi } from "vitest";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";

vi.mock("#is-development", () => ({ default: false }));

describe("production: an unwrapped source", () => {
  it("throws the code and the slot, naming the module and key in `by`", () => {
    const mod = createModule("m", {
      schema: { facts: { n: t.number() }, derivations: {}, events: {} },
      init: (f: any) => {
        f.n = 0;
      },
      sources: { feed: { attach: () => () => undefined } },
    } as never);
    let error: any;
    try {
      createSystem({ module: mod } as never);
    } catch (e) {
      error = e;
    }
    expect(error.message).toBe(`[Directive] ${FEATURE_MISSING} source`);
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.feature).toBe("source");
    expect(error.by).toBe('module "m" source "feed"');
  });
});
