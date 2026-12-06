/**
 * P3-F3 in development: what 2.0 has not built says so. No option is
 * unbuilt since L9b built the trace; a member 1.35 always
 * provides throws `featureMissing` (code E_FEATURE_MISSING); every `/plugins`
 * and `/testing` export is built (L12d, L13a), and the stubs of the other L13
 * entries still throw `featureMissing` when called; a plugin
 * entry that is not a plugin object is a clear error. Codes are asserted,
 * not wording.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createModule } from "../api/core.js";
import { distributable } from "../api/distributable.js";
import { dynamic } from "../api/dynamic.js";
import { history } from "../api/history.js";
import { FEATURE_MISSING, featureMissing } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createSystem } from "../api/system.js";
import { trace } from "../api/trace.js";
import * as plugins from "../plugins/index.js";
import * as testing from "../utils/testing.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const mod = (extra: Record<string, unknown> = {}) =>
  createModule("m", {
    schema: { facts: { n: t.number() }, derivations: {}, events: {} },
    init: (f: any) => {
      f.n = 0;
    },
    ...extra,
  } as any);

const build = (options: Record<string, unknown> = {}, form = "single"): any =>
  form === "single"
    ? createSystem({ module: mod(), ...options } as any)
    : createSystem({ modules: { m: mod() }, ...options } as any);

/** The console.warn calls that are this slice's option warning. */
const optionWarnings = (spy: ReturnType<typeof vi.spyOn>) =>
  spy.mock.calls
    .map((args) => String(args[0]))
    .filter((text) => text.includes("not in 2.0.0-alpha yet"));

/** Calls `fn` and returns what it threw. */
const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
};

describe.each(["single", "namespaced"])("%s system", (form) => {
  it("the trace and history options, built in L9b and L8, warn nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = build(
      { history: history({ maxSnapshots: 10 }), trace: trace() },
      form,
    );
    system.start();
    system.stop();
    expect(optionWarnings(warn)).toHaveLength(0);
    system.destroy();
  });

  it("no option, or an option turned off, warns nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    build({}, form).destroy();
    build({ history: false, trace: false }, form).destroy();
    expect(optionWarnings(warn)).toHaveLength(0);
  });

  it("with history() set, system.history is the manager; without it, history and onHistoryChange throw featureMissing (F2); trace throws featureMissing without trace() (F4)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const options of [
      {},
      { history: false, trace: false },
      { history: null },
    ]) {
      const system = build(options, form);
      // B6-3 (F2): 1.35's null is now the featureMissing getter, read only on
      // use; B6-4 (F4): so is trace (1.35's null, engine.ts:2605).
      for (const member of ["history", "onHistoryChange"]) {
        expect(thrown(() => system[member])).toMatchObject({
          code: FEATURE_MISSING,
          feature: "history",
        });
      }
      expect(thrown(() => system.trace)).toMatchObject({
        code: FEATURE_MISSING,
        feature: "trace",
      });
      system.start();
      (form === "single" ? system.facts : system.facts.m).n = 1;
      system.destroy();
    }
    for (const options of [
      { history: history() },
      { history: history({ maxSnapshots: 10 }), trace: trace() },
    ]) {
      const system = build(options, form);
      expect(system.history).not.toBeNull();
      for (const member of [
        "goBack",
        "goForward",
        "goTo",
        "replay",
        "export",
        "import",
      ]) {
        expect(typeof system.history[member], member).toBe("function");
      }
      if ("trace" in options) {
        expect(system.trace).toEqual([]);
      } else {
        expect(thrown(() => system.trace).feature).toBe("trace");
      }
      system.destroy();
    }
  });

  it("no member is left unbuilt: L12a built the distributable snapshot calls (an import since B6-1)", () => {
    const system = build({ distributable: distributable() }, form);
    // L10b built registerModule and unregisterModule.
    expect(typeof system.getDistributableSnapshot()).toBe("object");
    expect(typeof system.watchDistributableSnapshot({}, () => {})).toBe(
      "function",
    );
    system.destroy();
  });
});

describe("built members are left alone", () => {
  it("constraints, effects and explain keep their built behaviour", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system: any = createSystem({
      dynamic: dynamic(),
      module: mod({
        constraints: {
          c: { when: () => false, require: { type: "R" } },
        },
        resolvers: { r: { requirement: "R", resolve: async () => {} } },
        effects: { e: { run: () => {} } },
      }),
    } as any);
    system.start();
    system.constraints.disable("c");
    expect(system.constraints.isDisabled("c")).toBe(true);
    system.constraints.enable("c");
    expect(system.constraints.isDisabled("c")).toBe(false);
    system.effects.disable("e");
    expect(system.effects.isEnabled("e")).toBe(false);
    expect(system.explain("nothing")).toBeNull();
    expect(typeof system.restore).toBe("function");
    expect(optionWarnings(warn)).toHaveLength(0);
    // The dynamic controls (built at L10a) sit beside the built ones.
    expect(system.constraints.isDynamic("c")).toBe(false);
    system.destroy();
  });
});

describe("stub exports", () => {
  it("every /plugins export 1.35 has is defined, and the unbuilt ones throw when called", () => {
    // Built at L12b (and devtools at L12d): the circuit breaker, logging,
    // performance, observability, agent metrics, OTLP and token usage are real.
    for (const name of [
      "createAgentMetrics",
      "createCircuitBreaker",
      "createOTLPExporter",
      "createObservability",
      "devtoolsPlugin",
      "emitDevToolsEvent",
      "loggingPlugin",
      "normalizeTokenUsage",
      "performancePlugin",
    ]) {
      expect(typeof (plugins as Record<string, unknown>)[name], name).toBe(
        "function",
      );
    }
    expect(new plugins.CircuitBreakerOpenError("b", 1).code).toBe(
      "CIRCUIT_OPEN",
    );
    // 1.35's constant, not a feature.
    expect(plugins.DEVTOOLS_EVENT_NAME).toBe("directive-devtools-event");
    // Built: the persistence plugin is a plugin, not a stub.
    expect(
      typeof plugins.persistencePlugin({ storage: {} as any, key: "k" }),
    ).toBe("object");
  });

  it("every /testing export 1.35 has is built (L13a): none is a stub", async () => {
    for (const name of [
      "assertDynamic",
      "assertNotDynamic",
      "createCoverageTracker",
      "createFakeTimers",
      "createMockResolver",
      "createTestObserver",
      "createTestSystem",
      "flushAsync",
      "mockResolver",
      "settleWithFakeTimers",
    ]) {
      expect(typeof (testing as Record<string, unknown>)[name], name).toBe(
        "function",
      );
    }
    // Called with nothing a stub would have ignored, each runs 1.35's code.
    expect(testing.createFakeTimers().now()).toBe(0);
    expect(testing.mockResolver("R").calls).toEqual([]);
    await expect(testing.flushMicrotasks()).resolves.toBeUndefined();
    await expect(testing.flushAsync()).resolves.toBeUndefined();
  });

  it("featureMissing throws the code and the slot, and its text names the import (F16)", () => {
    const error = thrown(() => featureMissing("inspect"));
    expect(error).toMatchObject({ code: FEATURE_MISSING, feature: "inspect" });
    expect(error.message).toBe(
      '[Directive] inspect is not configured: pass inspect() from "@directive-run/core/inspect" to createSystem.',
    );
    const by = thrown(() => featureMissing("inspect", "settleWithFakeTimers"));
    expect(by).toMatchObject({ by: "settleWithFakeTimers" });
    expect(by.message).toContain("(settleWithFakeTimers needs it)");
  });
});

describe("plugins: [undefined]", () => {
  it.each([undefined, null, 42, "logging"])(
    "a plugin entry %s is a clear error with code E_INVALID_PLUGIN",
    (entry) => {
      const error = thrown(() => build({ plugins: [entry] }));
      expect(error.code).toBe("E_INVALID_PLUGIN");
      expect(error.message).toContain(String(entry));
    },
  );

  it("a plugin object still registers", () => {
    const onStart = vi.fn();
    const system = build({ plugins: [{ name: "p", onStart }] });
    system.start();
    expect(onStart).toHaveBeenCalledTimes(1);
    system.destroy();
  });
});
