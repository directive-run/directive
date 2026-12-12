/**
 * `hasFeature` is a type guard (the codemod's TODO: "probe with
 * hasFeature(system, history)"). In the true branch each member the slot adds
 * has its configured type, for the factory, a value it made and the slot's
 * name, on single-module and namespaced systems; the false branch keeps the
 * unconfigured type, so a call there is still a compile error. The type
 * checks run under `pnpm typecheck` (each @ts-expect-error must be needed);
 * the functions holding them are never called. The runtime checks confirm the
 * guard answers true only for a system built with the slot.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import { hasFeature } from "../api/feature.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { batch } from "../batch.js";
import { distributable } from "../distributable.js";
import { dynamic } from "../dynamic.js";
// Aliased, as a user would when a local is called `history`.
import { history as historyFeature } from "../history.js";
import type {
  HistoryAPI,
  MetaAccessor,
  SingleModuleSystem,
  TraceEntry,
} from "../index.js";
import { inspect } from "../inspect.js";
// Aliased: a binding named `meta` trips Vite's SSR rewrite of `import.meta`.
import { meta as metaFeature } from "../meta.js";
import { observe } from "../observe.js";
import { predicates } from "../predicates.js";
import { trace } from "../trace.js";

const schema = {
  facts: { n: t.number() },
  derivations: { double: t.number() },
};
const counter = () =>
  createModule("counter", {
    schema,
    init: (facts) => {
      facts.n = 1;
    },
    derive: { double: (facts) => facts.n * 2 },
  });
const single = () => createSystem({ module: counter() });
const namespaced = () => createSystem({ modules: { c: counter() } });
type Bare = ReturnType<typeof single> | ReturnType<typeof namespaced>;

// Every member each slot adds, read and called with its configured type.
const useHistory = (s: {
  history: HistoryAPI;
  onHistoryChange: (fn: () => void) => () => void;
}) => {
  s.history.goBack();
  const index: number = s.history.currentIndex;
  const off: () => void = s.onHistoryChange(() => {});
  off();
  return index;
};

describe("hasFeature narrows the system type", () => {
  it("factory form: each slot's members are configured in the true branch, single and namespaced", () => {
    const check = (system: Bare) => {
      if (hasFeature(system, historyFeature)) {
        system.history.goBack();
        const off: () => void = system.onHistoryChange(() => {});
        off();
        useHistory(system);
      }
      if (hasFeature(system, inspect)) {
        const unmet: unknown[] = system.inspect().unmet;
        const { inspect: detached } = system;
        detached();
        expect(unmet).toBeDefined();
      }
      if (hasFeature(system, observe)) {
        const off: () => void = system.observe(() => {});
        off();
      }
      if (hasFeature(system, trace)) {
        const entries: TraceEntry[] = system.trace;
        expect(entries.length).toBeGreaterThanOrEqual(0);
      }
      if (hasFeature(system, metaFeature)) {
        const accessor: MetaAccessor = system.meta;
        system.meta.constraint("id");
        expect(accessor).toBeDefined();
      }
      if (hasFeature(system, distributable)) {
        const snapshot: object = system.getDistributableSnapshot();
        const unwatch: () => void = system.watchDistributableSnapshot(
          {},
          () => {},
        );
        unwatch();
        expect(snapshot).toBeDefined();
      }
    };
    expect(typeof check).toBe("function");
  });

  it("a value the factory made and the slot's name narrow the same way", () => {
    const check = (system: Bare) => {
      if (hasFeature(system, historyFeature())) {
        useHistory(system);
      }
      if (hasFeature(system, "history")) {
        useHistory(system);
      }
      if (hasFeature(system, "inspect")) {
        system.inspect();
      }
      if (hasFeature(system, distributable())) {
        system.getDistributableSnapshot();
      }
      // A probe on one slot configures only that slot's members.
      if (hasFeature(system, "history")) {
        // @ts-expect-error pass inspect() from "@directive-run/core/inspect"
        system.inspect();
      }
    };
    expect(typeof check).toBe("function");
  });

  it("the false branch keeps the unconfigured type", () => {
    const check = (system: ReturnType<typeof single>) => {
      if (!hasFeature(system, historyFeature)) {
        // @ts-expect-error pass history() from "@directive-run/core/history"
        system.history.goBack();
        // @ts-expect-error pass history() from "@directive-run/core/history"
        system.onHistoryChange(() => {});
        return () => {};
      }
      // After the early return, the rest of the function is configured.
      system.history.goBack();
      return system.onHistoryChange(() => {});
    };
    const checkNs = (system: ReturnType<typeof namespaced>) => {
      if (hasFeature(system, observe)) {
        return system.observe(() => {});
      }
      // @ts-expect-error pass observe() from "@directive-run/core/observe"
      system.observe(() => {});
      return () => {};
    };
    expect([check, checkNs].length).toBe(2);
  });

  it("a conditional feature value is unconfigured until probed", () => {
    const dev = process.env.NODE_ENV !== "production";
    const system = createSystem({
      module: counter(),
      history: dev ? historyFeature({ maxSnapshots: 5 }) : undefined,
    });
    const uses = () => {
      // @ts-expect-error pass history() from "@directive-run/core/history"
      system.history.goBack();
      if (hasFeature(system, historyFeature)) {
        system.history.goBack();
        system.onHistoryChange(() => {})();
      }
    };
    expect(typeof uses).toBe("function");
    expect(hasFeature(system, historyFeature)).toBe(dev);
    system.destroy();
  });

  it("a configured system is unchanged; the result is still a boolean; slots with no members compile", () => {
    const full = createSystem({
      module: counter(),
      history: historyFeature(),
      inspect: inspect(),
    });
    const fullNs = createSystem({
      modules: { c: counter() },
      history: historyFeature(),
    });
    if (hasFeature(full, historyFeature)) {
      expectTypeOf(full.history).toEqualTypeOf<(typeof full)["history"]>();
      expectTypeOf(full.onHistoryChange).toEqualTypeOf<
        (typeof full)["onHistoryChange"]
      >();
    } else {
      // Not `never`: the false branch keeps the system's type.
      expectTypeOf(full).toEqualTypeOf<typeof full>();
    }
    if (hasFeature(fullNs, "history")) {
      expectTypeOf(fullNs.history).toEqualTypeOf<HistoryAPI>();
    } else {
      expectTypeOf(fullNs).toEqualTypeOf<typeof fullNs>();
    }
    // Annotated with every slot, but built without history(): the false
    // branch is reachable, so it must keep the type, not become `never`.
    const annotated: SingleModuleSystem<typeof schema> = single();
    if (!hasFeature(annotated, historyFeature)) {
      expectTypeOf(annotated).toEqualTypeOf<
        SingleModuleSystem<typeof schema>
      >();
      expect(typeof annotated.destroy).toBe("function");
    }
    annotated.destroy();
    const on = hasFeature(full, historyFeature);
    expectTypeOf(on).toEqualTypeOf<boolean>();
    const bare = single();
    for (const probe of [
      hasFeature(bare, batch),
      hasFeature(bare, predicates()),
      hasFeature(bare, dynamic),
      hasFeature(bare, "sources"),
      hasFeature(bare, "source"),
    ]) {
      expect(probe).toBe(false);
    }
    if (hasFeature(bare, dynamic)) {
      // Adds no system member: nothing changes.
      // @ts-expect-error pass history() from "@directive-run/core/history"
      bare.history.goBack();
    } else {
      expectTypeOf(bare).toEqualTypeOf<ReturnType<typeof single>>();
    }
    if (!hasFeature(bare, "sources")) {
      expectTypeOf(bare).toEqualTypeOf<ReturnType<typeof single>>();
    }
    // A slot name only known as a string, and a value that is no system,
    // prove nothing about the type.
    const slot: string = "history";
    const value: unknown = full;
    if (hasFeature(bare, slot)) {
      // @ts-expect-error pass history() from "@directive-run/core/history"
      bare.history.goBack();
    } else {
      expectTypeOf(bare).toEqualTypeOf<ReturnType<typeof single>>();
    }
    if (!hasFeature(value, historyFeature)) {
      expectTypeOf(value).toEqualTypeOf<unknown>();
    }
    full.destroy();
    fullNs.destroy();
    bare.destroy();
  });

  it("the guard is true only for a system built with the slot (runtime)", () => {
    const bare = single();
    const bareNs = namespaced();
    const full = createSystem({ module: counter(), history: historyFeature() });
    const fullNs = createSystem({
      modules: { c: counter() },
      trace: trace(),
    });
    for (const s of [bare, bareNs]) {
      expect(hasFeature(s, historyFeature)).toBe(false);
      expect(hasFeature(s, "history")).toBe(false);
      expect(hasFeature(s, trace())).toBe(false);
    }
    expect(hasFeature(full, historyFeature)).toBe(true);
    expect(hasFeature(full, historyFeature())).toBe(true);
    expect(hasFeature(full, "history")).toBe(true);
    expect(hasFeature(full, inspect)).toBe(false);
    // trace() brings inspect() (Q6).
    expect(hasFeature(fullNs, trace)).toBe(true);
    expect(hasFeature(fullNs, inspect)).toBe(true);
    expect(hasFeature(fullNs, "history")).toBe(false);
    full.start();
    expect(
      typeof (hasFeature(full, historyFeature) ? useHistory(full) : null),
    ).toBe("number");
    expect(hasFeature(bare, historyFeature) ? useHistory(bare) : null).toBe(
      null,
    );
    for (const s of [bare, bareNs, full, fullNs]) {
      s.destroy();
    }
  });
});
