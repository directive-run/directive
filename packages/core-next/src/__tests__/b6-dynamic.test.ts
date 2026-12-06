/**
 * B6-8 of the feature-imports RFC: dynamic definitions as an import (F9).
 * `dynamic: dynamic()` from "@directive-run/core/dynamic" gives `register`,
 * `assign`, `unregister`, `call`, `isDynamic` and `listDynamic` on
 * `system.constraints`, `resolvers`, `effects` and `derive`, as 1.35 does.
 * Without it each of those six throws featureMissing("dynamic") on use
 * (reading it), is not enumerable (a spread copy does not call it, as
 * B6-4's getters), and the rest of each member works. `registerModule` and
 * `unregisterModule` are not in row F9 and stay on every system. The
 * registry's semantics are the l10* tests', which pass dynamic() through
 * with-features.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { batch } from "../batch.js";
import { dynamic } from "../dynamic.js";
import { hasFeature } from "../index.js";
import { predicates } from "../predicates.js";
import type { ConstraintsControl, SingleModuleSystem } from "../types/index.js";
import { createSystemWithStatus } from "../utils/system-with-status.js";
import { createTestSystem } from "../utils/testing.js";

const MEMBERS = ["constraints", "resolvers", "effects", "derive"] as const;
const NAMES = [
  "register",
  "assign",
  "unregister",
  "call",
  "isDynamic",
  "listDynamic",
] as const;

const schema = {
  facts: { n: t.number(), hits: t.number() },
  derivations: { big: t.boolean() },
  events: { set: { n: t.number() } },
  requirements: { HIT: {} },
};

const moduleOf = (id = "m") =>
  createModule(id, {
    schema,
    init: (f) => {
      f.n = 0;
      f.hits = 0;
    },
    derive: { big: (f) => f.n >= 2 },
    events: {
      set: (f, e) => {
        f.n = e.n;
      },
    },
    constraints: {
      high: { when: (f) => f.n >= 5, require: { type: "HIT" } },
    },
    resolvers: {
      hit: {
        requirement: "HIT",
        resolve: async (_r, ctx) => {
          ctx.facts.hits += 1;
        },
      },
    },
    effects: { watch: { run: () => {} } },
  });

const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }

  return undefined;
};

describe("F9 configured: dynamic() gives the six members, as 1.35", () => {
  it("registers, assigns, calls, lists and unregisters on all four kinds beside the running static ones", async () => {
    const system = createSystem({ module: moduleOf(), dynamic: dynamic() });
    system.start();
    expect(hasFeature(system, dynamic)).toBe(true);
    expect(hasFeature(system, "dynamic")).toBe(true);

    // A derivation registered later reads the facts and is called now.
    system.derive.register("double", (f) => f.n * 2);
    system.events.set({ n: 3 });
    expect((system.derive as any).double).toBe(6);
    expect(system.derive.call<number>("double")).toBe(6);
    // The static derivation still reads.
    expect(system.derive.big).toBe(true);

    // A constraint registered later drives the static resolver.
    system.constraints.register("low", {
      when: (f) => f.n === 1,
      require: { type: "HIT" },
    });
    system.events.set({ n: 1 });
    await system.settle();
    expect(system.facts.hits).toBe(1);

    // An effect and a resolver registered later run.
    const ran: number[] = [];
    system.effects.register("seen", { run: (f) => void ran.push(f.n) });
    system.events.set({ n: 2 });
    await system.settle();
    expect(ran).toContain(2);
    system.resolvers.register("late", {
      requirement: "HIT",
      resolve: async () => {},
    });
    await system.resolvers.call("late", { type: "HIT" });

    for (const member of MEMBERS) {
      const id =
        member === "derive"
          ? "double"
          : member === "constraints"
            ? "low"
            : member === "effects"
              ? "seen"
              : "late";
      const control = system[member] as any;
      expect(control.isDynamic(id), member).toBe(true);
      expect(control.listDynamic(), member).toEqual([id]);
      // A static one is not dynamic.
      expect(control.isDynamic("high"), member).toBe(false);
    }

    // assign replaces a static definition.
    system.derive.assign("big", (f) => f.n >= 100);
    expect(system.derive.big).toBe(false);

    for (const member of MEMBERS) {
      const control = system[member] as any;
      control.unregister(control.listDynamic()[0]);
      expect(control.listDynamic(), member).toEqual([]);
    }
    system.destroy();
  });

  it("the six are enumerable, as 1.35's", () => {
    const system = createSystem({ module: moduleOf(), dynamic: dynamic() });
    for (const member of ["constraints", "resolvers", "effects"] as const) {
      expect(Object.keys(system[member]), member).toEqual(
        expect.arrayContaining([...NAMES]),
      );
    }
    system.destroy();
  });

  it("namespaced: the same members, by namespace-free id", () => {
    const system = createSystem({
      modules: { a: moduleOf("a") },
      dynamic: dynamic(),
    });
    system.start();
    system.constraints.register("late", {
      when: () => false,
      require: { type: "HIT" },
    });
    expect(system.constraints.isDynamic("late")).toBe(true);
    expect(system.constraints.listDynamic()).toEqual(["late"]);
    system.destroy();
  });

  it("batch() and predicates() checks still fire through register and assign (B6-5, B6-7)", () => {
    const system: any = createSystem({
      module: moduleOf(),
      dynamic: dynamic(),
    });
    system.start();
    // An unwrapped enabled batch: featureMissing("batch"), naming the resolver.
    const late = {
      requirement: "HIT",
      batch: { enabled: true },
      resolveBatch: async () => {},
    };
    for (const [op, id] of [
      ["register", "late"],
      ["assign", "hit"],
    ] as const) {
      expect(
        thrown(() => system.resolvers[op](id, late)),
        op,
      ).toMatchObject({
        code: FEATURE_MISSING,
        feature: "batch",
      });
    }
    // Wrapped, it registers.
    system.resolvers.register("late", { ...late, batch: batch() });
    expect(system.resolvers.isDynamic("late")).toBe(true);
    // A data form without predicates(): featureMissing("predicates").
    for (const [op, id] of [
      ["register", "data"],
      ["assign", "high"],
    ] as const) {
      expect(
        thrown(() =>
          system.constraints[op](id, {
            when: { n: 9 },
            require: { type: "HIT" },
          }),
        ),
        op,
      ).toMatchObject({ code: FEATURE_MISSING, feature: "predicates" });
    }
    expect(system.constraints.isDynamic("data")).toBe(false);
    system.destroy();

    // With predicates() the data form registers.
    const withForms: any = createSystem({
      module: moduleOf(),
      dynamic: dynamic(),
      predicates: predicates(),
    });
    withForms.constraints.register("data", {
      when: { n: 9 },
      require: { type: "HIT" },
    });
    expect(withForms.constraints.isDynamic("data")).toBe(true);
    withForms.destroy();
  });
});

describe("F9 unconfigured: each of the six throws featureMissing('dynamic') on use", () => {
  it.each(MEMBERS)("system.%s: all six throw, naming the import", (member) => {
    const system = createSystem({ module: moduleOf() });
    expect(hasFeature(system, dynamic)).toBe(false);
    const control = system[member] as any;
    for (const name of NAMES) {
      const error = thrown(() => control[name]);
      expect(error, name).toMatchObject({
        code: FEATURE_MISSING,
        feature: "dynamic",
      });
      expect(error.message, name).toBe(
        '[Directive] dynamic is not configured: pass dynamic() from "@directive-run/core/dynamic" to createSystem.',
      );
      // Not silently ignored: a call through a destructured name throws too.
      expect(() => control[name]("x", {}), name).toThrow(/dynamic\(\)/);
    }
    system.destroy();
  });

  it("namespaced: the same on constraints, resolvers and effects", () => {
    const system = createSystem({ modules: { a: moduleOf("a") } });
    // A namespaced system's derive holds module names: 1.35's has none of
    // the six there (undefined, configured or not), and neither does this.
    expect((system.derive as any).register).toBeUndefined();
    for (const member of ["constraints", "resolvers", "effects"] as const) {
      for (const name of NAMES) {
        expect(
          thrown(() => (system[member] as any)[name]),
          `${member}.${name}`,
        ).toMatchObject({ code: FEATURE_MISSING, feature: "dynamic" });
      }
    }
    system.destroy();
  });

  it("the rest of each member works, and a spread or key listing does not throw", async () => {
    const system = createSystem({ module: moduleOf() });
    system.start();
    system.constraints.disable("high");
    expect(system.constraints.isDisabled("high")).toBe(true);
    system.constraints.enable("high");
    expect(system.constraints.isDisabled("high")).toBe(false);
    system.effects.disable("watch");
    expect(system.effects.isEnabled("watch")).toBe(false);
    system.events.set({ n: 5 });
    await system.settle();
    expect(system.derive.big).toBe(true);
    expect(system.facts.hits).toBe(1);
    for (const member of MEMBERS) {
      const control = system[member] as Record<string, unknown>;
      // Not enumerable, so neither a spread nor Object.keys reads them.
      const copy = { ...control };
      for (const name of NAMES) {
        expect(Object.hasOwn(copy, name), `${member}.${name}`).toBe(false);
      }
      expect(Object.keys(control)).not.toEqual(
        expect.arrayContaining(["register"]),
      );
    }
    system.destroy();
  });

  it("registerModule and unregisterModule need no import (not in row F9)", async () => {
    const system = createSystem({ module: moduleOf() }) as any;
    system.start();
    const extra = createModule("extra", {
      schema: {
        facts: { x: t.number() },
        derivations: {},
        events: {},
        requirements: {},
      },
      init: (f) => {
        f.x = 1;
      },
    });
    system.registerModule(extra);
    expect(system.facts.x).toBe(1);
    await system.unregisterModule("extra");
    expect(system.facts.x).toBeUndefined();
    system.destroy();
  });

  it("dynamic: true is refused, naming the import", () => {
    expect(
      thrown(() =>
        // @ts-expect-error `dynamic:` takes dynamic(), not `true`.
        createSystem({ module: moduleOf(), dynamic: true }),
      ).message,
    ).toBe(
      '[Directive] createSystem\'s `dynamic:` takes dynamic() from "@directive-run/core/dynamic".',
    );
  });
});

describe("F9 pass-through", () => {
  it("createTestSystem passes dynamic() through; without it the six throw", () => {
    const system: any = createTestSystem({
      module: moduleOf(),
      dynamic: dynamic(),
    } as never);
    system.constraints.register("late", {
      when: () => false,
      require: { type: "HIT" },
    });
    expect(system.constraints.listDynamic()).toEqual(["late"]);
    system.destroy();
    const bare: any = createTestSystem({ module: moduleOf() } as never);
    expect(thrown(() => bare.derive.register).feature).toBe("dynamic");
    bare.destroy();
  });

  it("createSystemWithStatus passes dynamic() through; without it the six throw", () => {
    const { system } = createSystemWithStatus({
      module: moduleOf(),
      dynamic: dynamic(),
    } as never) as any;
    system.effects.register("late", { run: () => {} });
    expect(system.effects.isDynamic("late")).toBe(true);
    system.destroy();
    const bare = createSystemWithStatus({ module: moduleOf() } as never) as any;
    expect(thrown(() => bare.system.effects.isDynamic).feature).toBe("dynamic");
    bare.system.destroy();
  });
});

describe("F9 types", () => {
  it("unconfigured: every use of the six is a compile error naming the import; configured: none", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const bare = createSystem({ module: moduleOf() });
    const full = createSystem({ module: moduleOf(), dynamic: dynamic() });
    // Never called: `pnpm typecheck` checks each @ts-expect-error below.
    const uses = () => {
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.constraints.register("x", { when: () => true, require: null });
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.constraints.listDynamic();
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.resolvers.call("x", { type: "HIT" });
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.resolvers.isDynamic("x");
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.effects.unregister("x");
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.effects.assign("watch", { run: () => {} });
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.derive.register("x", () => 1);
      // @ts-expect-error pass dynamic() from "@directive-run/core/dynamic"
      bare.derive.listDynamic();
      // The rest of each member is typed as before.
      bare.constraints.disable("high");
      bare.effects.isEnabled("watch");
      const big: boolean = bare.derive.big;
      // Configured: as 1.35's types.
      full.constraints.register("x", { when: () => true, require: null });
      full.constraints.listDynamic();
      full.resolvers.isDynamic("x");
      full.effects.unregister("x");
      full.derive.register("x", () => 1);
      const listed: string[] = full.derive.listDynamic();

      return [big, listed];
    };
    // An unconfigured system still passes where 1.35's types are annotated.
    const annotated: SingleModuleSystem<typeof schema> = bare;
    const control: ConstraintsControl = bare.constraints;
    expect([typeof uses, !!annotated, !!control]).toEqual([
      "function",
      true,
      true,
    ]);
    bare.destroy();
    full.destroy();
  });
});
