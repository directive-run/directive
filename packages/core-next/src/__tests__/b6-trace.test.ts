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
import { history } from "../history.js";
import { FEATURE, hasFeature } from "../index.js";
import { inspect } from "../inspect.js";
import { meta } from "../meta.js";
import { observe } from "../observe.js";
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

  // The 1.35 oracle's "the status properties > enumerable, configurable
  // accessors" also lists trace, which F4 (like F2) turns into a getter that
  // throws when unconfigured, so the ratchet drops that case (v2-passing.json
  // `removed`); this pins what it still covers, and trace's two shapes.
  it("the status accessors keep 1.35's shape; an unconfigured trace is a hidden getter a spread never calls", () => {
    const off = build(form);
    for (const key of ["isRunning", "isSettled", "isInitialized", "isReady"]) {
      const descriptor = Object.getOwnPropertyDescriptor(off, key);
      expect(typeof descriptor?.get).toBe("function");
      expect(descriptor?.enumerable).toBe(true);
      expect(descriptor?.configurable).toBe(true);
      expect(Object.keys(off)).toContain(key);
    }
    const hidden = Object.getOwnPropertyDescriptor(off, "trace");
    expect(typeof hidden?.get).toBe("function");
    expect(hidden?.enumerable).toBe(false);
    expect(hidden?.configurable).toBe(true);
    expect(Object.keys(off)).not.toContain("trace");
    expect("trace" in { ...off }).toBe(false);
    expect(thrown(() => off.trace)).toMatchObject({ code: FEATURE_MISSING });

    const on = build(form, { trace: trace() });
    const shown = Object.getOwnPropertyDescriptor(on, "trace");
    expect(typeof shown?.get).toBe("function");
    expect(shown?.enumerable).toBe(true);
    expect(shown?.configurable).toBe(true);
    expect(Object.keys(on)).toContain("trace");
    off.destroy();
    on.destroy();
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
    "%s: with trace(), inspect() read in the first onInit works and already carries the trace",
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

describe("a configured feature is whole at the first onInit, as in 1.35 (B6-4 review)", () => {
  /** What an onInit reads of each configured member (1.35: probe-before). */
  const look = (s: any) => ({
    trace: s.trace,
    hasTrace: hasFeature(s, "trace"),
    traceEnabled: s.inspect().traceEnabled,
    inspectTrace: s.inspect().trace,
    history: typeof s.history,
    observe: typeof s.observe,
    meta: typeof s.meta,
    explain: typeof s.explain,
  });
  const whole = {
    trace: [],
    hasTrace: true,
    traceEnabled: true,
    inspectTrace: [],
    history: "object",
    observe: "function",
    meta: "object",
    explain: "function",
  };

  it.each([
    ["single", "trace()", () => ({ trace: trace() })],
    ["namespaced", "trace()", () => ({ trace: trace() })],
    [
      "single",
      "trace() + inspect()",
      () => ({ trace: trace(), inspect: inspect() }),
    ],
    [
      "namespaced",
      "trace() + inspect()",
      () => ({ trace: trace(), inspect: inspect() }),
    ],
  ])(
    "%s, %s: the first (synchronous) and second onInit see system.trace [] and inspect()'s trace fields",
    async (form, _, options) => {
      const seen: [string, Record<string, unknown>][] = [];
      const reader = (name: string) => ({
        name,
        onInit: (s: any) => seen.push([name, look(s)]),
      });
      const all = {
        ...options(),
        history: history(),
        observe: observe(),
        meta: meta(),
        plugins: [reader("first"), reader("second")],
      };
      const system = build(form, all);
      // The first onInit runs while createSystem builds the system.
      expect(seen.map(([name]) => name)).toEqual(["first"]);
      await tick();
      expect(seen).toEqual([
        ["first", whole],
        ["second", whole],
      ]);
      system.destroy();
    },
  );

  it("a plugin's onInit pass starts after the last part, before the module's onInit", () => {
    const order: string[] = [];
    const mod = createModule("m", {
      schema: { facts: {}, derivations: {}, events: {}, requirements: {} },
      hooks: { onInit: () => order.push("module") },
    });
    const system = createSystem({
      module: mod,
      trace: trace(),
      plugins: [
        {
          name: "p",
          onInit: (s: any) => order.push(`plugin:${s.inspect().traceEnabled}`),
        },
      ],
    } as any);
    expect(order).toEqual(["plugin:true", "module"]);
    system.destroy();
  });

  it("without trace(), the first onInit still gets featureMissing for system.trace", () => {
    let error: any;
    const system = build("single", {
      plugins: [
        {
          name: "p",
          onInit: (s: any) => {
            error = thrown(() => s.trace);
          },
        },
      ],
    });
    expect(error).toMatchObject({ code: FEATURE_MISSING, feature: "trace" });
    system.destroy();
  });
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
