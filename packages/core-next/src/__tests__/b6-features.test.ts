// @vitest-environment happy-dom
/**
 * B6-0 + B6-1 of the feature-imports RFC: the feature seam (F15, F16) and
 * inspect and distributable as imports (F5, F10), with their internal sites
 * (§1.1): devtools detects inspect (F17), clobberLoopPlugin, the testing
 * helpers and computeInspectState require it, createTestSystem installs it.
 * B6-2: observe and meta as imports (F6, F7) and their sites (F18 to F21).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeInspectState } from "../adapter-utils.js";
import { dynamic } from "../api/dynamic.js";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { distributable as distributableEntry } from "../distributable.js";
import { FEATURE, hasFeature } from "../index.js";
import { inspect as inspectEntry } from "../inspect.js";
import { meta as metaEntry } from "../meta.js";
import { observe as observeEntry } from "../observe.js";
import {
  clobberAlertPlugin,
  clobberLoopPlugin,
  createAuditLedger,
  devtoolsPlugin,
} from "../plugins/index.js";
import { trace } from "../trace.js";
import {
  createCoverageTracker,
  createTestObserver,
  createTestSystem,
  settleWithFakeTimers,
} from "../utils/testing.js";

const inspect = inspectEntry;
const distributable = distributableEntry;
const observe = observeEntry;
const meta = metaEntry;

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

  it("trace() with no inspect installs inspect() (B6-4, Q6)", () => {
    const system = build({ trace: trace() });
    expect(hasFeature(system, "inspect")).toBe(true);
    expect(system.inspect().traceEnabled).toBe(true);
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
    const full = createSystem({
      module: counter(),
      inspect: inspect(),
      meta: meta(),
    });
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
      meta: meta(),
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
    // meta is a getter, not a method: the copy keeps it throwing.
    for (const copy of [system, named]) {
      expect(thrown(() => (copy as any).meta)).toMatchObject({
        code: FEATURE_MISSING,
        feature: "meta",
      });
    }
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

describe("B6-2: observe and meta (F6, F7)", () => {
  it("unconfigured, they throw featureMissing naming the import, only on use", () => {
    const bare = createSystem({ module: counter() });
    const observeError = thrown(() => bare.observe);
    expect(observeError).toMatchObject({
      code: FEATURE_MISSING,
      feature: "observe",
    });
    expect(observeError.message).toContain('"@directive-run/core/observe"');
    const metaError = thrown(() => bare.meta);
    expect(metaError).toMatchObject({ code: FEATURE_MISSING, feature: "meta" });
    expect(metaError.message).toContain('"@directive-run/core/meta"');
    expect(hasFeature(bare, observe)).toBe(false);
    expect(hasFeature(bare, "meta")).toBe(false);
    // A spread copy does not call the getters.
    expect(() => ({ ...bare })).not.toThrow();
    bare.destroy();
  });

  it("configured, observe hears the system and meta answers", () => {
    const system = createSystem({
      module: createModule("m", {
        schema: { facts: { n: t.number() } },
        init: (facts) => {
          facts.n = 1;
        },
      }),
      observe: observe(),
      meta: meta(),
    });
    expect(hasFeature(system, observe)).toBe(true);
    expect(hasFeature(system, meta)).toBe(true);
    const seen: string[] = [];
    const stop = system.observe((event) => seen.push(event.type));
    system.start();
    system.facts.n = 2;
    expect(seen).toContain("fact.change");
    expect(system.meta.byTag("pii")).toEqual([]);
    stop();
    system.destroy();
  });

  it("without meta(), definitions' meta is not frozen or read, at build or at registration (F7)", () => {
    const build = () => {
      const label = { label: "c", tags: ["pii"] };
      const mod = createModule("m", {
        schema: { facts: { n: t.number() } },
        init: (facts) => {
          facts.n = 0;
        },
        constraints: {
          c: { when: () => false, require: { type: "X" }, meta: label },
        } as never,
      });

      return { mod, label };
    };
    const later = () => ({
      when: () => false,
      require: { type: "Y" },
      meta: { label: "later" },
    });

    const bare = build();
    const off = createSystem({
      dynamic: dynamic(),
      module: bare.mod,
    }) as any;
    expect(bare.mod.constraints!.c!.meta).toBe(bare.label);
    expect(Object.isFrozen(bare.label)).toBe(false);
    const offLate = later();
    off.constraints.register("late", offLate);
    expect(Object.isFrozen(offLate.meta)).toBe(false);
    off.destroy();

    const full = build();
    const on = createSystem({
      dynamic: dynamic(),
      module: full.mod,
      meta: meta(),
    }) as any;
    expect(Object.isFrozen(full.mod.constraints!.c!.meta)).toBe(true);
    expect(on.meta.constraint("c")).toMatchObject({ label: "c" });
    const onLate = later();
    on.constraints.register("late", onLate);
    expect(Object.isFrozen(onLate.meta)).toBe(true);
    on.destroy();
  });

  it("registerModule works on a system without meta()", () => {
    const system = createSystem({ module: counter() }) as any;
    system.start();
    system.registerModule(
      createModule("extra", {
        schema: { facts: { x: t.number() } },
        init: (facts) => {
          facts.x = 3;
        },
        meta: { label: "extra" },
      }),
    );
    expect(system.facts.x).toBe(3);
    system.destroy();
  });

  it("devtools warns about a missing inspect once per system, not once per process", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const api = () => (window as any).__DIRECTIVE__;
    const names = ["b62-one", "b62-two"];
    const systems = names.map((name) =>
      createSystem({
        module: counter(),
        plugins: [devtoolsPlugin({ name, panel: false } as never)],
      }),
    );
    for (const name of [...names, ...names]) {
      expect(api().inspect(name)).toBeNull();
    }
    const warned = warn.mock.calls.filter((c) =>
      String(c[0]).includes("inspect not configured"),
    );
    expect(warned).toHaveLength(2);
    for (const system of systems) {
      system.destroy();
    }
  });
});

describe("B6-2: devtools detects meta (§1.1)", () => {
  const labelled = () =>
    createModule("lab", {
      schema: {
        facts: { n: t.number(), done: t.number() },
        events: { inc: {} },
        requirements: { LOAD: {} },
      },
      init: (facts: any) => {
        facts.n = 0;
        facts.done = 0;
      },
      events: {
        inc: (facts: any) => {
          facts.n = facts.n + 1;
        },
      },
      constraints: {
        c: {
          when: (facts: any) => facts.n > facts.done,
          require: { type: "LOAD" },
          meta: { label: "C" },
        },
      },
      resolvers: {
        r: {
          requirement: "LOAD",
          resolve: async (_req: any, ctx: any) => {
            ctx.facts.done = ctx.facts.n;
          },
          meta: { label: "R" },
        },
      },
      effects: { e: { run: () => {}, meta: { label: "E" } } },
    } as never);

  const HOOKED = [
    "constraint.evaluate",
    "resolver.start",
    "resolver.complete",
    "effect.run",
  ];

  /** Two dispatches; returns the hooked events and the console errors. */
  const run = async (name: string, options: Record<string, unknown>) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const system = createSystem({
      module: labelled(),
      inspect: inspect(),
      plugins: [devtoolsPlugin({ name, trace: true, panel: false } as never)],
      ...options,
    } as never) as any;
    system.start();
    for (let i = 0; i < 2; i++) {
      system.dispatch({ type: "inc" });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const events = (window as any).__DIRECTIVE__
      .getEvents(name)
      .filter((e: { type: string }) => HOOKED.includes(e.type));
    const errors = error.mock.calls.length;
    system.destroy();

    return { events, errors };
  };

  it("without meta(), the hooks still log their events, with no label", async () => {
    const { events, errors } = await run("b62-meta-off", {});
    expect(errors).toBe(0);
    for (const type of HOOKED) {
      expect(events.some((e: { type: string }) => e.type === type)).toBe(true);
    }
    for (const e of events) {
      expect(e.data).not.toHaveProperty("label");
    }
  });

  it("with meta(), the hooks' events carry the label", async () => {
    const { events, errors } = await run("b62-meta-on", { meta: meta() });
    expect(errors).toBe(0);
    const label = (type: string) =>
      events.find((e: { type: string }) => e.type === type)?.data.label;
    expect(label("constraint.evaluate")).toBe("C");
    expect(label("resolver.start")).toBe("R");
    expect(label("resolver.complete")).toBe("R");
    expect(label("effect.run")).toBe("E");
  });
});

describe("B6-2: plugins require their slots at attach (F18 to F20)", () => {
  const ticks = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  /** The onInit errors createSystem's plugin manager logged. */
  const attach = async (options: Record<string, unknown>) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const system = createSystem({ module: counter(), ...options } as never);
    await ticks();
    const errors = error.mock.calls
      .filter((c) => String(c[0]).includes("Plugin error"))
      .map((c) => c[1] as { plugin: string; hook: string; error: any });
    error.mockRestore();
    (system as any).destroy();

    return errors;
  };
  const missing = (plugin: string, feature: string, by: string) => [
    {
      plugin,
      hook: "onInit",
      error: { code: FEATURE_MISSING, feature, by },
    },
  ];

  it("clobberLoopPlugin requires meta as well as inspect (F18)", async () => {
    expect(
      await attach({
        inspect: inspect(),
        plugins: [clobberLoopPlugin().plugin],
      }),
    ).toMatchObject(missing("clobber-loop", "meta", "clobberLoopPlugin"));
    expect(
      await attach({
        inspect: inspect(),
        meta: meta(),
        plugins: [clobberLoopPlugin().plugin],
      }),
    ).toEqual([]);
  });

  it("clobberAlertPlugin requires meta (F19)", async () => {
    expect(await attach({ plugins: [clobberAlertPlugin()] })).toMatchObject(
      missing("clobber-alert", "meta", "clobberAlertPlugin"),
    );
    expect(
      await attach({ meta: meta(), plugins: [clobberAlertPlugin()] }),
    ).toEqual([]);
  });

  it("createAuditLedger requires observe, inspect, and meta unless it captures PII (F20)", async () => {
    const ledger = (capturePII = false) =>
      createAuditLedger({ capturePII }).plugin;
    expect(
      await attach({ inspect: inspect(), meta: meta(), plugins: [ledger()] }),
    ).toMatchObject(missing("audit-ledger", "observe", "createAuditLedger"));
    expect(
      await attach({ observe: observe(), meta: meta(), plugins: [ledger()] }),
    ).toMatchObject(missing("audit-ledger", "inspect", "createAuditLedger"));
    expect(
      await attach({
        observe: observe(),
        inspect: inspect(),
        plugins: [ledger()],
      }),
    ).toMatchObject(missing("audit-ledger", "meta", "createAuditLedger"));
    expect(
      await attach({
        observe: observe(),
        inspect: inspect(),
        plugins: [ledger(true)],
      }),
    ).toEqual([]);
    expect(
      await attach({
        observe: observe(),
        inspect: inspect(),
        meta: meta(),
        plugins: [ledger()],
      }),
    ).toEqual([]);
  });
});

describe("B6-2: testing helpers and observe (F21)", () => {
  it("createTestObserver and createCoverageTracker require observe on entry", () => {
    const bare = createSystem({ module: counter(), inspect: inspect() });
    expect(thrown(() => createTestObserver(bare as never))).toMatchObject({
      code: FEATURE_MISSING,
      feature: "observe",
      by: "createTestObserver",
    });
    expect(thrown(() => createCoverageTracker(bare as never))).toMatchObject({
      code: FEATURE_MISSING,
      feature: "observe",
      by: "createCoverageTracker",
    });
    const full = createSystem({
      module: counter(),
      inspect: inspect(),
      observe: observe(),
    });
    const observer = createTestObserver(full as never);
    full.start();
    expect(observer.ofType("system.start")).toHaveLength(1);
    observer.dispose();
    expect(() => createCoverageTracker(full as never)).not.toThrow();
    bare.destroy();
    full.destroy();
  });

  it("createTestSystem installs observe when the options lack it, and keeps a caller's own", () => {
    const system = createTestSystem({ module: counter() });
    expect(hasFeature(system, observe)).toBe(true);
    const observer = createTestObserver(system as never);
    system.start();
    expect(observer.ofType("system.start")).toHaveLength(1);
    observer.dispose();
    system.destroy();
    const own = observe();
    const install = vi.spyOn(own, "install");
    const named = createTestSystem({ modules: { c: counter() }, observe: own });
    expect(install).toHaveBeenCalledTimes(1);
    named.destroy();
  });
});
