// @vitest-environment happy-dom
/**
 * B6-3 of the feature-imports RFC: history as an import (F1), its
 * unconfigured members throw featureMissing (F2), zeroConfig no longer turns
 * it on (F3), the snapshotModules check moves into history()'s install (§7),
 * and its internal sites (§1.1): buildHistoryState and the devtools panel
 * detect it, createTestSystem's copy keeps its getters, a plugin that reads
 * it in onInit sees the slot.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildHistoryState } from "../adapter-utils.js";
import { requireFeature } from "../api/feature.js";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { history } from "../history.js";
import { FEATURE, hasFeature } from "../index.js";
import {
  setupHistoryButtons,
  updateHistoryControls,
} from "../plugins/devtools-panel.js";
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

describe.each(["single", "namespaced"])("%s form (F1, F2)", (form) => {
  it("history() carries its slot, and hasFeature answers for it", () => {
    expect(history()[FEATURE]).toBe("history");
    const on = build(form, { history: history() });
    const off = build(form);
    expect(hasFeature(on, history)).toBe(true);
    expect(hasFeature(on, "history")).toBe(true);
    expect(hasFeature(off, history)).toBe(false);
    on.destroy();
    off.destroy();
  });

  it.each([
    ["absent", {}],
    ["false", { history: false }],
    ["null", { history: null }],
    ["undefined", { history: undefined }],
  ])(
    "%s: off like absent; history and onHistoryChange throw featureMissing only on use",
    (_, options) => {
      const system = build(form, options);
      expect(() => ({ ...system })).not.toThrow();
      for (const member of ["history", "onHistoryChange"]) {
        const error = thrown(() => system[member]);
        expect(error).toMatchObject({
          code: FEATURE_MISSING,
          feature: "history",
        });
        expect(error.message).toContain('"@directive-run/core/history"');
      }
      system.start();
      system.destroy();
    },
  );

  it("1.35's `history: true` is an error at createSystem: the slot takes history()", () => {
    expect(() => build(form, { history: true })).toThrow(
      /takes history\(\) from "@directive-run\/core\/history"/,
    );
    expect(() => build(form, { history: { maxSnapshots: 5 } })).toThrow(
      /takes history\(\)/,
    );
  });

  it("configured, it snapshots, navigates and tells onHistoryChange", async () => {
    const system = build(form, { history: history({ maxSnapshots: 3 }) });
    const listener = vi.fn();
    system.onHistoryChange(listener);
    system.start();
    const bump = form === "single" ? system.events.bump : system.events.a.bump;
    const read = () => (form === "single" ? system.facts.n : system.facts.a.n);
    for (let i = 0; i < 4; i++) {
      bump();
      await tick();
    }
    expect(read()).toBe(4);
    expect(system.history.snapshots.length).toBe(3);
    expect(listener).toHaveBeenCalled();
    system.history.goBack(1);
    expect(read()).toBe(3);
    system.destroy();
  });

  it("zeroConfig no longer turns history on, and keeps its error boundary (F3)", () => {
    const system = build(form, { zeroConfig: true });
    expect(hasFeature(system, history)).toBe(false);
    expect(thrown(() => system.history)).toMatchObject({
      feature: "history",
    });
    system.destroy();
    const on = build(form, { zeroConfig: true, history: history() });
    expect(hasFeature(on, history)).toBe(true);
    expect(Array.isArray(on.history.snapshots)).toBe(true);
    on.destroy();
  });
});

describe("snapshotModules, checked in history()'s install (RFC §7)", () => {
  it("single-module mode warns that it has no effect", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createSystem({
      module: counter(),
      history: history({ snapshotModules: ["counter"] }),
    } as any).destroy();
    expect(
      warn.mock.calls.filter((c) =>
        String(c[0]).includes("snapshotModules has no effect in single-module"),
      ),
    ).toHaveLength(1);
  });

  it("namespaced: an unknown entry warns with the module list; known ones do not", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createSystem({
      modules: { a: counter("a"), b: counter("b") },
      history: history({ snapshotModules: ["a", "nope"] }),
    } as any).destroy();
    const texts = warn.mock.calls.map((c) => String(c[0]));
    expect(texts.filter((x) => x.includes("snapshotModules"))).toEqual([
      '[Directive] history.snapshotModules entry "nope" doesn\'t match any module. Available modules: a, b',
    ]);
  });

  it("namespaced: a module left out takes no snapshot on its events", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const system: any = createSystem({
      modules: { a: counter("a"), b: counter("b") },
      history: history({ snapshotModules: ["a"] }),
    } as any);
    system.start();
    await tick();
    const before = system.history.snapshots.length;
    system.events.b.bump();
    await tick();
    expect(system.history.snapshots.length).toBe(before);
    system.events.a.bump();
    await tick();
    expect(system.history.snapshots.length).toBe(before + 1);
    system.destroy();
  });

  it("no history(), no check: the option is not read", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createSystem({ module: counter() }).destroy();
    expect(
      warn.mock.calls.filter((c) => String(c[0]).includes("snapshotModules")),
    ).toHaveLength(0);
  });
});

describe("internal consumers of history (§1.1)", () => {
  it("buildHistoryState detects history: null without it, the state with it (Q10)", () => {
    const off = createSystem({ module: counter() });
    expect(buildHistoryState(off as never)).toBeNull();
    const on = createSystem({ module: counter(), history: history() });
    on.start();
    expect(buildHistoryState(on as never)?.canGoBack).toBe(false);
    off.destroy();
    on.destroy();
  });

  it("the devtools panel detects history: the section is hidden and the buttons do nothing", () => {
    const refs = {
      historySection: document.createElement("div"),
      historyLabel: document.createElement("span"),
      undoBtn: document.createElement("button"),
      redoBtn: document.createElement("button"),
    } as never as Parameters<typeof updateHistoryControls>[0];
    const off: any = createSystem({ module: counter() });
    updateHistoryControls(refs, off);
    expect(refs.historySection.style.display).toBe("none");
    setupHistoryButtons(refs, off);
    expect(() => refs.undoBtn.click()).not.toThrow();
    expect(() => refs.redoBtn.click()).not.toThrow();
    off.destroy();

    const on: any = createSystem({ module: counter(), history: history() });
    on.start();
    updateHistoryControls(refs, on);
    expect(refs.historySection.style.display).toBe("flex");
    on.destroy();
  });

  it("plugins that read history in onInit, through createSystem's plugins:: one detects, one requires", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: unknown[] = [];
    // Detects (§1.1): keeps 1.35's null without the feature.
    const detector = {
      name: "history-detector",
      onInit: (s: any) => {
        seen.push(hasFeature(s, history) ? s.history.snapshots.length : null);
      },
    };
    // Requires (§1.1): fails loudly at attach, naming the import and itself.
    const requirer = {
      name: "history-requirer",
      onInit: (s: any) => {
        requireFeature(s, "history", "historyRequirer");
        seen.push(typeof s.onHistoryChange);
      },
    };
    const pluginErrors = () =>
      error.mock.calls.filter((c) => String(c[0]).includes("Plugin error"));
    const on = createSystem({
      module: counter(),
      history: history(),
      plugins: [detector as never, requirer as never],
    });
    await tick();
    expect(seen).toEqual([0, "function"]);
    expect(pluginErrors()).toHaveLength(0);
    on.destroy();

    const off = createSystem({
      module: counter(),
      plugins: [detector as never, requirer as never],
    });
    await tick();
    expect(seen.slice(2)).toEqual([null]);
    expect(pluginErrors()).toHaveLength(1);
    expect(pluginErrors()[0]![1]).toMatchObject({
      plugin: "history-requirer",
      hook: "onInit",
      error: {
        code: FEATURE_MISSING,
        feature: "history",
        by: "historyRequirer",
      },
    });
    off.destroy();
  });

  it("onSnapshot and onHistoryNavigate fire only with history()", async () => {
    const hooks = { snap: 0, nav: 0 };
    const plugin = {
      name: "hooks",
      onSnapshot: () => {
        hooks.snap++;
      },
      onHistoryNavigate: () => {
        hooks.nav++;
      },
    };
    const off: any = createSystem({
      module: counter(),
      plugins: [plugin as never],
    });
    off.start();
    off.events.bump();
    await tick();
    expect(hooks).toEqual({ snap: 0, nav: 0 });
    off.destroy();
    const on: any = createSystem({
      module: counter(),
      history: history(),
      plugins: [plugin as never],
    });
    on.start();
    on.events.bump();
    await tick();
    on.events.bump();
    await tick();
    on.history.goBack(1);
    expect(hooks.snap).toBeGreaterThan(0);
    expect(hooks.nav).toBe(1);
    on.destroy();
  });

  it("createTestSystem passes history through, and its copy keeps the getters", () => {
    const off: any = createTestSystem({ module: counter() } as never);
    expect(thrown(() => off.history)).toMatchObject({
      code: FEATURE_MISSING,
      feature: "history",
    });
    expect(thrown(() => off.onHistoryChange)).toMatchObject({
      feature: "history",
    });
    off.destroy();
    const on: any = createTestSystem({
      module: counter(),
      history: history(),
    } as never);
    expect(hasFeature(on, history)).toBe(true);
    expect(Array.isArray(on.history.snapshots)).toBe(true);
    on.destroy();
  });
});
