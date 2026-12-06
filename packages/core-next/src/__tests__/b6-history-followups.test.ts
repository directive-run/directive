/**
 * B6-3 follow-ups: createSystemWithStatus takes every feature option
 * createSystem takes and passes it through; the worker installs history()
 * from its `config.history` data and leaves it off otherwise; history(null)
 * is history() with defaults.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getWorkerModuleRegistry,
  handleWorkerMessages,
  registerWorkerModule,
} from "../adapters/worker.js";
import { distributable } from "../api/distributable.js";
import { inspect } from "../api/inspect.js";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { history } from "../history.js";
import { hasFeature } from "../index.js";
import { meta } from "../meta.js";
import { observe } from "../observe.js";
import { trace } from "../trace.js";
import { createSystemWithStatus } from "../utils/system-with-status.js";

// Every system createSystem builds, so a test can reach the worker's own.
const { built } = vi.hoisted(() => ({ built: [] as any[] }));
vi.mock("../api/system.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/system.js")>();

  return {
    ...actual,
    createSystem: (options: any) => {
      const system = (actual.createSystem as any)(options);
      built.push(system);

      return system;
    },
  };
});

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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("did not throw");
};

afterEach(() => {
  built.length = 0;
  vi.restoreAllMocks();
});

describe("createSystemWithStatus passes feature options through", () => {
  it("history() works on the system it returns, alongside the status plugin", async () => {
    const { system, statusPlugin } = createSystemWithStatus({
      module: counter(),
      history: history({ maxSnapshots: 2 }),
    });
    expect(hasFeature(system, history)).toBe(true);
    system.start();
    for (let i = 0; i < 3; i++) {
      system.events.bump();
      await tick();
    }
    expect(system.facts.n).toBe(3);
    expect(system.history.snapshots.length).toBe(2);
    system.history.goBack(1);
    expect(system.facts.n).toBe(2);
    expect(statusPlugin.getStatus("ANY").isLoading).toBe(false);
    system.destroy();
  });

  it.each([
    ["absent", {}],
    ["false", { history: false as const }],
    ["null", { history: null }],
  ])("history %s: off, and its members throw featureMissing", (_, extra) => {
    const { system } = createSystemWithStatus({ module: counter(), ...extra });
    expect(hasFeature(system, history)).toBe(false);
    expect(thrown(() => system.history)).toMatchObject({
      code: FEATURE_MISSING,
      feature: "history",
    });
  });

  it("meta, inspect, observe, distributable and trace pass through too", () => {
    const { system } = createSystemWithStatus({
      module: counter(),
      meta: meta(),
      inspect: inspect(),
      observe: observe(),
      distributable: distributable(),
      trace: trace(),
    });
    for (const feature of [meta, inspect, observe, distributable, trace]) {
      expect(hasFeature(system, feature)).toBe(true);
    }
    expect(built.at(-1)).toBe(system);
    expect(typeof system.inspect().unmet).not.toBe("undefined");

    const { system: bare } = createSystemWithStatus({ module: counter() });
    for (const feature of [meta, inspect, observe, distributable, trace]) {
      expect(hasFeature(bare, feature)).toBe(false);
    }
  });
});

describe("the worker installs history() from config.history", () => {
  let onmessage: ((event: { data: unknown }) => unknown) | null;

  beforeEach(() => {
    onmessage = null;
    vi.stubGlobal("postMessage", () => {});
    vi.stubGlobal("self", {
      set onmessage(handler: (event: { data: unknown }) => unknown) {
        onmessage = handler;
      },
      get onmessage() {
        return onmessage as (event: { data: unknown }) => unknown;
      },
    });
    registerWorkerModule("counter", counter());
    handleWorkerMessages();
  });

  afterEach(() => {
    getWorkerModuleRegistry().clear();
    vi.unstubAllGlobals();
  });

  const send = async (message: unknown) => {
    await onmessage?.({ data: message });
    await tick();
  };
  const initWith = async (history?: unknown) => {
    await send({
      type: "INIT",
      config:
        history === undefined
          ? { moduleNames: ["counter"] }
          : { moduleNames: ["counter"], history },
    });
    expect(built).toHaveLength(1);

    return built[0];
  };

  it("history: true installs history() with defaults", async () => {
    const system = await initWith(true);
    expect(hasFeature(system, history)).toBe(true);
    await send({ type: "START" });
    const before = system.history.snapshots.length;
    await send({ type: "DISPATCH", event: { type: "counter::bump" } });
    expect(system.facts.counter.n).toBe(1);
    expect(system.history.snapshots.length).toBeGreaterThan(before);
    await send({ type: "DESTROY" });
  });

  it("a config object installs history() with its maxSnapshots", async () => {
    const system = await initWith({ maxSnapshots: 2 });
    expect(hasFeature(system, history)).toBe(true);
    await send({ type: "START" });
    for (let i = 0; i < 4; i++) {
      await send({ type: "DISPATCH", event: { type: "counter::bump" } });
    }
    expect(system.facts.counter.n).toBe(4);
    expect(system.history.snapshots.length).toBe(2);
    await send({ type: "DESTROY" });
  });

  it.each([
    ["absent", undefined],
    ["false", false],
  ])("history %s leaves it off", async (_, value) => {
    const system = await initWith(value);
    expect(hasFeature(system, history)).toBe(false);
    expect(thrown(() => system.history)).toMatchObject({
      code: FEATURE_MISSING,
      feature: "history",
    });
    // The worker's own features stay on either way.
    expect(hasFeature(system, inspect)).toBe(true);
    expect(hasFeature(system, distributable)).toBe(true);
  });
});

describe("history(null)", () => {
  it("is history() with defaults: no TypeError in development, and it snapshots", async () => {
    const feature = history(null);
    expect(feature.options_).toEqual({});
    for (const form of ["single", "namespaced"] as const) {
      const system: any =
        form === "single"
          ? createSystem({ module: counter(), history: history(null) } as any)
          : createSystem({
              modules: { a: counter("a") },
              history: history(null),
            } as any);
      expect(hasFeature(system, history)).toBe(true);
      system.start();
      (form === "single" ? system.events.bump : system.events.a.bump)();
      await tick();
      expect(system.history.snapshots.length).toBeGreaterThan(0);
      system.destroy();
    }
  });
});
