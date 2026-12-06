/**
 * B6-4 of the feature-imports RFC: the trace as an import (F4), its
 * unconfigured member throws featureMissing only on use (F2's rule), and
 * trace() brings inspect() when the options lack it (Q6). Also B6-3's
 * carried follow-up: an empty slot's getters exist before the first plugin's
 * onInit, so a plugin that reads an unconfigured member there gets
 * featureMissing, while trace()'s inspect is already installed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { FEATURE, hasFeature } from "../index.js";
import { inspect } from "../inspect.js";
import { trace } from "../trace.js";
import { createSystemWithStatus } from "../utils/system-with-status.js";
import { createTestSystem } from "../utils/testing.js";

const counter = (id = "counter") =>
  createModule(id, {
    schema: {
      facts: { n: t.number() },
      derivations: {},
      events: { bump: {} },
      requirements: {},
    },
    init: (facts) => {
      facts.n = 0;
    },
    events: {
      bump: (facts) => {
        facts.n += 1;
      },
    },
  });

const build = (form: string, options: Record<string, unknown> = {}): any =>
  form === "single"
    ? createSystem({ module: counter(), ...options } as any)
    : createSystem({ modules: { a: counter("a") }, ...options } as any);

const bump = (form: string, system: any) =>
  form === "single" ? system.events.bump() : system.events.a.bump();

const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("did not throw");
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(["single", "namespaced"])("%s form (F4, Q6)", (form) => {
  it("trace() carries its slot and brings inspect(); hasFeature answers for both", () => {
    expect(trace()[FEATURE]).toBe("trace");
    expect(trace().with_[0][FEATURE]).toBe("inspect");
    const on = build(form, { trace: trace() });
    const off = build(form);
    expect(hasFeature(on, trace)).toBe(true);
    expect(hasFeature(on, "inspect")).toBe(true);
    expect(hasFeature(off, "trace")).toBe(false);
    on.destroy();
    off.destroy();
  });

  it.each([
    ["absent", {}],
    ["false", { trace: false }],
    ["null", { trace: null }],
    ["undefined", { trace: undefined }],
  ])(
    "%s: off; system.trace throws featureMissing naming the import, only on use",
    (_, options) => {
      const system = build(form, options);
      system.start();
      bump(form, system);
      const error = thrown(() => system.trace);
      expect(error).toMatchObject({ code: FEATURE_MISSING, feature: "trace" });
      expect(error.message).toContain('"@directive-run/core/trace"');
      system.destroy();
    },
  );

  it("trace() records each pass in a ring of maxRuns, and inspect() carries it", async () => {
    const system = build(form, { trace: trace({ maxRuns: 2 }) });
    system.start();
    for (let i = 0; i < 4; i++) {
      bump(form, system);
      await tick();
    }
    expect(system.trace.length).toBe(2);
    expect(Object.isFrozen(system.trace)).toBe(true);
    const inspection = system.inspect();
    expect(inspection.traceEnabled).toBe(true);
    expect(inspection.trace).toEqual(system.trace);
    system.destroy();
  });

  it.each([
    ["absent", {}],
    ["false", { inspect: false }],
  ])("inspect %s: trace() installs inspect() (Q6)", (_, options) => {
    const system = build(form, { ...options, trace: trace() });
    expect(system.inspect().traceEnabled).toBe(true);
    system.destroy();
  });

  it("the caller's own inspect() is the one installed, and trace extends it", () => {
    const own = inspect();
    const install = vi.spyOn(own, "install");
    const system = build(form, { inspect: own, trace: trace() });
    expect(install).toHaveBeenCalledTimes(1);
    expect(system.inspect().traceEnabled).toBe(true);
    system.destroy();
  });

  it("a value from another slot under trace: is refused", () => {
    expect(() => build(form, { trace: inspect() })).toThrow(/trace\(\)/);
  });
});

describe("plugins' onInit, through createSystem's plugins: (B6-3 follow-up)", () => {
  const members = [
    ["trace", "trace"],
    ["history", "history"],
    ["history", "onHistoryChange"],
    ["meta", "meta"],
    ["observe", "observe"],
    ["inspect", "inspect"],
    ["distributable", "getDistributableSnapshot"],
  ] as const;

  it.each(["single", "namespaced"])(
    "%s: every unconfigured member read in the first and a later onInit throws featureMissing",
    async (form) => {
      const seen: Record<string, unknown>[] = [];
      const reader = (name: string) => ({
        name,
        onInit: (s: any) => {
          const row: Record<string, unknown> = {};
          for (const [, member] of members) {
            let error: any;
            try {
              void s[member];
            } catch (e) {
              error = e;
            }
            row[member] = error?.code === FEATURE_MISSING && error.feature;
          }
          seen.push(row);
        },
      });
      const system = build(form, {
        plugins: [reader("first"), reader("second")],
      });
      // The first onInit runs while createSystem builds the system.
      expect(seen).toHaveLength(1);
      await tick();
      expect(seen).toHaveLength(2);
      const expected = Object.fromEntries(
        members.map(([owner, member]) => [member, owner]),
      );
      expect(seen).toEqual([expected, expected]);
      system.destroy();
    },
  );

  it.each(["single", "namespaced"])(
    "%s: with trace(), inspect() read in the first onInit works, and trace extends it after",
    async (form) => {
      const seen: unknown[] = [];
      const plugin = {
        name: "inspect-reader",
        onInit: (s: any) => {
          seen.push(hasFeature(s, "inspect"), typeof s.inspect().unmet);
        },
      };
      const system = build(form, { trace: trace(), plugins: [plugin] });
      expect(seen).toEqual([true, "object"]);
      expect(system.inspect().traceEnabled).toBe(true);
      system.start();
      bump(form, system);
      await tick();
      expect(system.trace.length).toBeGreaterThan(0);
      system.destroy();
    },
  );
});

describe("internal consumers (§1.1)", () => {
  it("createTestSystem passes trace() through (its copy reads trace once, as 1.35), and throws without it", () => {
    const on = createTestSystem({ module: counter(), trace: trace() } as any);
    expect((on as any).trace).toEqual([]);
    on.destroy();
    const off = createTestSystem({ module: counter() } as any);
    expect(thrown(() => (off as any).trace).feature).toBe("trace");
    off.destroy();
  });

  it("createSystemWithStatus passes trace() through", () => {
    const { system } = createSystemWithStatus({
      module: counter(),
      trace: trace(),
    } as any);
    expect((system as any).trace).toEqual([]);
    expect(
      thrown(
        () => createSystemWithStatus({ module: counter() } as any).system.trace,
      ).feature,
    ).toBe("trace");
    system.destroy();
  });
});
