// @vitest-environment happy-dom
/**
 * B6-0 + B6-1 of the feature-imports RFC: the feature seam (F15, F16) and
 * inspect and distributable as imports (F5, F10), with their internal sites
 * (§1.1): devtools detects inspect (F17), clobberLoopPlugin, the testing
 * helpers and computeInspectState require it, createTestSystem installs it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeInspectState } from "../adapter-utils.js";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { distributable as distributableEntry } from "../distributable.js";
import { FEATURE, hasFeature } from "../index.js";
import { inspect as inspectEntry } from "../inspect.js";
import { clobberLoopPlugin, devtoolsPlugin } from "../plugins/index.js";
import {
  createCoverageTracker,
  createTestSystem,
  settleWithFakeTimers,
} from "../utils/testing.js";

const inspect = inspectEntry;
const distributable = distributableEntry;

const counter = () =>
  createModule("counter", {
    schema: { facts: { n: t.number() }, derivations: { double: t.number() } },
    init: (facts) => {
      facts.n = 1;
    },
    derive: { double: (facts) => facts.n * 2 },
  });

const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("did not throw");
};

const IMPORT_TEXT = (slot: string) =>
  `[Directive] ${slot} is not configured: pass ${slot}() from "@directive-run/core/${slot}" to createSystem.`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the feature seam", () => {
  it("a feature value carries its slot under FEATURE", () => {
    expect(inspect()[FEATURE]).toBe("inspect");
    expect(distributable()[FEATURE]).toBe("distributable");
  });

  it("hasFeature is true for a configured slot, false otherwise, and never throws", () => {
    const bare = createSystem({ module: counter() });
    const full = createSystem({
      module: counter(),
      inspect: inspect(),
      distributable: distributable(),
    });
    for (const probe of [inspect, inspect(), "inspect"] as const) {
      expect(hasFeature(full, probe)).toBe(true);
      expect(hasFeature(bare, probe)).toBe(false);
    }
    expect(hasFeature(full, distributable)).toBe(true);
    expect(hasFeature(bare, distributable)).toBe(false);
    expect(hasFeature(null, inspect)).toBe(false);
    expect(hasFeature({}, "inspect")).toBe(false);
    bare.destroy();
    full.destroy();
  });

  it("a system carries no slots key: no own symbol, nothing in a spread (1.35 hydration-scope parity)", () => {
    const bare = createSystem({ module: counter() });
    const full = createSystem({
      module: counter(),
      inspect: inspect(),
      distributable: distributable(),
    });
    for (const system of [bare, full]) {
      // 1.35 systems have no own symbol keys, enumerable or not.
      expect(Object.getOwnPropertySymbols(system)).toEqual([]);
      const copy = { ...system };
      expect(Object.getOwnPropertySymbols(copy)).toEqual([]);
      // A bare spread is not the system: it has no slots of its own.
      expect(hasFeature(copy, "inspect")).toBe(false);
      expect(JSON.stringify(Object.keys(copy))).not.toContain("slots");
    }
    expect(hasFeature(full, "inspect")).toBe(true);
    expect(hasFeature(full, distributable)).toBe(true);
    expect(hasFeature(bare, "inspect")).toBe(false);
    bare.destroy();
    full.destroy();
  });

  it("a value in the wrong slot is an error at createSystem", () => {
    expect(() =>
      createSystem({ module: counter(), inspect: distributable() as never }),
    ).toThrow(
      'createSystem\'s `inspect:` takes inspect() from "@directive-run/core/inspect"',
    );
  });
});

describe.each(["single", "namespaced"])("%s form", (form) => {
  const build = (options: Record<string, unknown> = {}): any =>
    createSystem(
      (form === "single"
        ? { module: counter(), ...options }
        : { modules: { c: counter() }, ...options }) as never,
    );

  it("unconfigured inspect and distributable throw featureMissing naming the import", () => {
    const system = build();
    system.start();
    for (const [read, slot] of [
      [() => system.inspect(), "inspect"],
      [() => system.inspect, "inspect"],
      [() => system.getDistributableSnapshot(), "distributable"],
      [() => system.watchDistributableSnapshot({}, () => {}), "distributable"],
    ] as const) {
      const error = thrown(read);
      expect(error).toMatchObject({ code: FEATURE_MISSING, feature: slot });
      expect(error.message).toBe(IMPORT_TEXT(slot));
    }
    // Core members stay: explain is on every system.
    expect(system.explain("nope")).toBeNull();
    system.destroy();
  });

  it("configured, they work and do not throw", () => {
    const system = build({
      inspect: inspect(),
      distributable: distributable(),
    });
    system.start();
    expect(system.inspect().unmet).toEqual([]);
    expect(system.getDistributableSnapshot().data).toEqual(expect.any(Object));
    const off = system.watchDistributableSnapshot({}, () => {});
    expect(typeof off).toBe("function");
    off();
    system.destroy();
  });

  it("with trace on and no inspect, inspect still throws featureMissing", () => {
    const system = build({ trace: true });
    expect(thrown(() => system.inspect()).feature).toBe("inspect");
    system.destroy();
  });
});

describe("internal consumers (§1.1)", () => {
  it("devtools detects inspect: null inspection and one development warning without it (F17)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const bare = createSystem({
      module: counter(),
      plugins: [devtoolsPlugin({ name: "b6-bare", panel: false } as never)],
    });
    bare.start();
    const api = (window as any).__DIRECTIVE__;
    expect(api.inspect("b6-bare")).toBeNull();
    expect(api.inspect("b6-bare")).toBeNull();
    const warned = warn.mock.calls.filter((c) =>
      String(c[0]).includes("inspect not configured"),
    );
    expect(warned).toHaveLength(1);
    const full = createSystem({
      module: counter(),
      inspect: inspect(),
      plugins: [devtoolsPlugin({ name: "b6-full", panel: false } as never)],
    });
    full.start();
    expect(api.inspect("b6-full")).toMatchObject({ unmet: [] });
    bare.destroy();
    full.destroy();
  });

  it("clobberLoopPlugin requires inspect at attach (its onInit), outside its cache's try", () => {
    const bare = createSystem({ module: counter() });
    const error = thrown(() =>
      clobberLoopPlugin().plugin.onInit!(bare as never),
    );
    expect(error).toMatchObject({
      code: FEATURE_MISSING,
      feature: "inspect",
      by: "clobberLoopPlugin",
    });
    const full = createSystem({ module: counter(), inspect: inspect() });
    expect(() =>
      clobberLoopPlugin().plugin.onInit!(full as never),
    ).not.toThrow();
    bare.destroy();
    full.destroy();
  });

  it("settleWithFakeTimers, createCoverageTracker and computeInspectState require inspect on entry", async () => {
    const bare = createSystem({ module: counter() });
    await expect(
      settleWithFakeTimers(bare as never, () => {}),
    ).rejects.toMatchObject({
      code: FEATURE_MISSING,
      by: "settleWithFakeTimers",
    });
    expect(thrown(() => createCoverageTracker(bare as never))).toMatchObject({
      by: "createCoverageTracker",
    });
    expect(thrown(() => computeInspectState(bare as never))).toMatchObject({
      by: "computeInspectState",
    });
    const full = createSystem({ module: counter(), inspect: inspect() });
    full.start();
    await expect(settleWithFakeTimers(full, () => {})).resolves.toBeUndefined();
    expect(computeInspectState(full as never).unmet).toEqual([]);
    bare.destroy();
    full.destroy();
  });

  it("a plugin's onInit sees the slots through createSystem's plugins: (B1)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: boolean[] = [];
    const probe = {
      name: "probe",
      onInit: (s: unknown) => {
        seen.push(hasFeature(s, "inspect"));
      },
    };
    const full = createSystem({
      module: counter(),
      inspect: inspect(),
      plugins: [probe as never, clobberLoopPlugin().plugin as never],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([true]);
    const pluginErrors = () =>
      error.mock.calls.filter((c) => String(c[0]).includes("Plugin error"));
    expect(pluginErrors()).toHaveLength(0);
    full.destroy();

    const bare = createSystem({
      module: counter(),
      plugins: [clobberLoopPlugin().plugin as never],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(pluginErrors()).toHaveLength(1);
    expect(pluginErrors()[0]![1]).toMatchObject({
      plugin: "clobber-loop",
      hook: "onInit",
      error: {
        code: FEATURE_MISSING,
        feature: "inspect",
        by: "clobberLoopPlugin",
      },
    });
    bare.destroy();
    error.mockRestore();
  });

  it("createTestSystem's copy keeps an empty slot's featureMissing getters (F3)", () => {
    const system = createTestSystem({ module: counter() });
    expect(thrown(() => system.getDistributableSnapshot())).toMatchObject({
      code: FEATURE_MISSING,
      feature: "distributable",
    });
    const named = createTestSystem({ modules: { c: counter() } });
    expect(
      thrown(() => (named as any).watchDistributableSnapshot(() => {})),
    ).toMatchObject({ code: FEATURE_MISSING, feature: "distributable" });
    system.destroy();
    named.destroy();
  });

  it("createTestSystem installs inspect when the options lack it, and keeps a caller's own", async () => {
    const system = createTestSystem({ module: counter() });
    system.start();
    expect(hasFeature(system, inspect)).toBe(true);
    expect(system.inspect().unmet).toEqual([]);
    await system.waitForIdle();
    system.destroy();
    const own = inspect();
    const install = vi.spyOn(own, "install");
    const named = createTestSystem({ modules: { c: counter() }, inspect: own });
    expect(install).toHaveBeenCalledTimes(1);
    expect(hasFeature(named, "inspect")).toBe(true);
    named.destroy();
  });
});
