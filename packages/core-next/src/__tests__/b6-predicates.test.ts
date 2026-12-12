/**
 * B6-7 of the feature-imports RFC: the data forms as an import (F13).
 * `predicates: predicates()` from "@directive-run/core/predicates" runs a
 * constraint's data `when`, an effect's data `on`, an event's `patch` and a
 * derivation's data `compute` as 1.35 does. Without it each throws
 * featureMissing("predicates") when it registers: at createSystem,
 * registerModule and a later register/assign. That replaces a TypeError at
 * the first compute or dispatch and two silent failures (an effect's data
 * `on` auto-tracked, a constraint's data `when` skipped). Function forms
 * never need it. The forms' semantics are the l11* tests', which pass
 * predicates() too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getWorkerModuleRegistry,
  handleWorkerMessages,
  registerWorkerModule,
} from "../adapters/worker.js";
import { dynamic } from "../api/dynamic.js";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { hasFeature } from "../index.js";
import { predicates } from "../predicates.js";
import { createSystemWithStatus } from "../utils/system-with-status.js";
import { createTestSystem } from "../utils/testing.js";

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

beforeEach(() => {
  built.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }

  return undefined;
};

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

const schema = {
  facts: { n: t.number(), other: t.number() },
  derivations: { big: t.boolean(), label: t.string() },
  events: { set: { n: t.number() }, bump: {} },
  requirements: { HIT: {} },
};
const init = (facts: any) => {
  facts.n = 0;
  facts.other = 0;
};

/** Each data form alone in a module, over fact `f` (`calls`: what ran). */
const forms = (calls: string[], f = "n") => ({
  // A constraint with only a data `when` (silently skipped before B6-7).
  constraint: {
    constraints: {
      high: { when: { [f]: { $gte: 2 } }, require: { type: "HIT" } },
    },
    resolvers: {
      hit: { requirement: "HIT", resolve: async () => void calls.push("hit") },
    },
  },
  // An effect with only a data `on` (silently auto-tracked before B6-7).
  effect: {
    effects: {
      watch: { on: { [f]: { $gte: 2 } }, run: () => void calls.push("effect") },
    },
  },
  // An event `{ patch }`.
  event: {
    events: {
      set: { patch: { $set: { [f]: { $ref: "n" } } } },
      bump: () => {},
    },
  },
  // A derivation `{ compute }`: a predicate and a template.
  derivation: {
    derive: {
      big: { compute: { [f]: { $gte: 2 } } },
      label: { compute: { $template: `${f}=\${${f}}` } },
    },
  },
});
type Form = keyof ReturnType<typeof forms>;
const FORMS: Form[] = ["constraint", "effect", "event", "derivation"];

const moduleOf = (extra: Record<string, unknown>, id = "m") =>
  createModule(id, {
    schema,
    init,
    events: { set: (f: any, e: any) => void (f.n = e.n), bump: () => {} },
    derive: { big: (f: any) => f.n >= 2, label: (f: any) => `n=${f.n}` },
    ...extra,
  } as never);

/** The forms as functions: never need predicates(). */
const functionForms = (calls: string[]) =>
  moduleOf({
    constraints: {
      high: { when: (f: any) => f.n >= 2, require: { type: "HIT" } },
    },
    resolvers: {
      hit: { requirement: "HIT", resolve: async () => void calls.push("hit") },
    },
    effects: {
      watch: {
        deps: ["n"],
        run: (f: any) => void (f.n >= 2 && calls.push("effect")),
      },
    },
  });

describe("F13: each data form needs predicates()", () => {
  it.each(FORMS)(
    "a %s data form throws at createSystem without it, naming the import, the definition and the module",
    (form) => {
      const error = thrown(() =>
        createSystem({ module: moduleOf(forms([])[form]) } as never),
      );
      expect(error).toMatchObject({
        code: FEATURE_MISSING,
        feature: "predicates",
      });
      const name = {
        constraint: "high",
        effect: "watch",
        event: "set",
        derivation: "big",
      }[form];
      expect(error.message).toBe(
        `[Directive] predicates is not configured: pass predicates() from "@directive-run/core/predicates" to createSystem (${form} "${name}" of module "m" needs it).`,
      );
    },
  );

  it.each(FORMS)(
    "a %s data form throws in the namespaced form, naming its module",
    (form) => {
      const error = thrown(() =>
        createSystem({
          modules: {
            a: moduleOf({}, "a"),
            auth: moduleOf(forms([])[form], "auth"),
          },
        } as never),
      );
      expect(error.feature).toBe("predicates");
      expect(error.message).toContain(` of module "auth" needs it`);
    },
  );

  it("with predicates(), a constraint with only a data `when` requires when it matches", async () => {
    const calls: string[] = [];
    const system: any = createSystem({
      module: moduleOf(forms(calls).constraint),
      predicates: predicates(),
    } as never);
    system.start();
    await flush();
    expect(calls).toEqual([]);
    system.facts.n = 2;
    await system.settle();
    expect(calls).toEqual(["hit"]);
    system.destroy();
  });

  it("with predicates(), an effect with only a data `on` runs as its gate says, not on every read", async () => {
    const calls: string[] = [];
    const system: any = createSystem({
      module: moduleOf(forms(calls).effect),
      predicates: predicates(),
    } as never);
    system.start();
    await flush();
    expect(calls).toEqual([]);
    system.facts.other = 1;
    await flush();
    expect(calls).toEqual([]);
    system.facts.n = 2;
    await flush();
    expect(calls).toEqual(["effect"]);
    system.destroy();
  });

  it("with predicates(), a patch event and data derivations run", async () => {
    const system: any = createSystem({
      module: moduleOf({ ...forms([]).event, ...forms([]).derivation }),
      predicates: predicates(),
    } as never);
    system.start();
    expect(system.read("big")).toBe(false);
    expect(system.read("label")).toBe("n=0");
    system.dispatch({ type: "set", n: 3 });
    expect(system.facts.n).toBe(3);
    expect(system.read("big")).toBe(true);
    expect(system.read("label")).toBe("n=3");
    expect(hasFeature(system, predicates)).toBe(true);
    system.destroy();
  });

  it("function forms need no predicates() and run", async () => {
    const calls: string[] = [];
    const system: any = createSystem({ module: functionForms(calls) } as never);
    expect(hasFeature(system, "predicates")).toBe(false);
    system.start();
    system.dispatch({ type: "set", n: 2 });
    await system.settle();
    expect(system.read("big")).toBe(true);
    expect(calls.sort()).toEqual(["effect", "hit"]);
    system.destroy();
  });

  it("an effect's data `on` with `deps`, and an event with a handler and a patch, need none", () => {
    expect(
      thrown(() =>
        createSystem({
          module: moduleOf({
            effects: { w: { on: { n: 1 }, deps: ["n"], run: () => {} } },
            events: {
              set: { handler: () => {}, patch: { $set: { n: 1 } } },
              bump: () => {},
            },
          }),
        } as never).destroy(),
      ),
    ).toBeUndefined();
  });

  it("a value that is not predicates() is refused", () => {
    expect(
      thrown(() =>
        // @ts-expect-error: `predicates:` takes predicates(), not `true`.
        createSystem({ module: moduleOf({}), predicates: true }),
      ).message,
    ).toContain(
      '`predicates:` takes predicates() from "@directive-run/core/predicates"',
    );
  });
});

describe("F13: later registrations", () => {
  const kinds: [string, string, Record<string, unknown>][] = [
    ["constraints", "constraint", { when: { n: 2 }, require: { type: "HIT" } }],
    ["effects", "effect", { on: { n: 2 }, run: () => {} }],
    ["derive", "derivation", { compute: { n: 2 } }],
  ];

  it.each(kinds)(
    "%s.register and .assign of a data form throw without predicates()",
    (member, kind, def) => {
      const system: any = createSystem({
        dynamic: dynamic(),
        module: moduleOf({}),
      } as never);
      system.start();
      const id = kind === "derivation" ? "big" : "late";
      for (const op of ["register", "assign"]) {
        const error = thrown(() =>
          system[member][op](op === "assign" ? id : "late", def),
        );
        expect(error, op).toMatchObject({
          code: FEATURE_MISSING,
          feature: "predicates",
        });
        expect(error.message).toContain(
          `(${kind} "${op === "assign" ? id : "late"}" of module "m" needs it)`,
        );
      }
      expect(system[member].isDynamic("late")).toBe(false);
      // A function form registers.
      const fn =
        kind === "constraint"
          ? { when: () => false, require: { type: "HIT" } }
          : kind === "effect"
            ? { run: () => {} }
            : () => 1;
      expect(thrown(() => system[member].register("late", fn))).toBeUndefined();
      system.destroy();
    },
  );

  it.each(kinds)(
    "%s.register of a data form works with predicates()",
    (member, _kind, def) => {
      const system: any = createSystem({
        dynamic: dynamic(),
        module: moduleOf({}),
        predicates: predicates(),
      } as never);
      system.start();
      expect(
        thrown(() => system[member].register("late", def)),
      ).toBeUndefined();
      expect(system[member].isDynamic("late")).toBe(true);
      system.destroy();
    },
  );

  it.each(FORMS)(
    "registerModule with a %s data form throws before anything registers",
    (form) => {
      const system: any = createSystem({ module: moduleOf({}) } as never);
      const late = (extra: Record<string, unknown>) =>
        createModule("late", {
          schema: { ...schema, facts: { x: t.number() } },
          init: (f: any) => void (f.x = 0),
          ...extra,
        } as never);
      const error = thrown(() =>
        system.registerModule(late(forms([], "x")[form])),
      );
      expect(error).toMatchObject({
        code: FEATURE_MISSING,
        feature: "predicates",
      });
      expect(error.message).toContain(`of module "late" needs it`);
      // Nothing registered: the same facts register now (no schema collision).
      expect(thrown(() => system.registerModule(late({})))).toBeUndefined();
      system.destroy();
    },
  );

  it("namespaced registerModule: throws and leaves the namespace free; with predicates() it registers", () => {
    const bare: any = createSystem({
      modules: { a: moduleOf({}, "a") },
    } as never);
    const error = thrown(() =>
      bare.registerModule("z", moduleOf(forms([]).derivation, "z")),
    );
    expect(error.feature).toBe("predicates");
    expect(error.message).toContain(
      '(derivation "big" of module "z" needs it)',
    );
    expect(Object.keys(bare.facts)).not.toContain("z");
    expect(
      thrown(() => bare.registerModule("z", moduleOf({}, "z"))),
    ).toBeUndefined();
    bare.destroy();

    const sys: any = createSystem({
      modules: { a: moduleOf({}, "a") },
      predicates: predicates(),
    } as never);
    sys.registerModule("z", moduleOf(forms([]).derivation, "z"));
    sys.start();
    expect(sys.derive.z.label).toBe("n=0");
    sys.destroy();
  });
});

describe("F13: the entries that build a system", () => {
  it("createTestSystem passes predicates() through, and without it a data form throws", async () => {
    const system: any = createTestSystem({
      module: moduleOf(forms([]).event),
      predicates: predicates(),
    } as never);
    system.start();
    system.dispatch({ type: "set", n: 4 });
    expect(system.facts.n).toBe(4);
    system.destroy();
    expect(
      thrown(() =>
        createTestSystem({ module: moduleOf(forms([]).event) } as never),
      ).feature,
    ).toBe("predicates");
  });

  it("createSystemWithStatus passes predicates() through, and without it a data form throws", () => {
    const { system } = createSystemWithStatus({
      module: moduleOf(forms([]).derivation),
      predicates: predicates(),
    } as never) as any;
    system.start();
    expect(system.read("label")).toBe("n=0");
    system.destroy();
    expect(
      thrown(() =>
        createSystemWithStatus({
          module: moduleOf(forms([]).derivation),
        } as never),
      ).feature,
    ).toBe("predicates");
  });

  describe("the worker passes predicates() through", () => {
    let onmessage: ((event: { data: unknown }) => unknown) | null;
    const posted: any[] = [];

    beforeEach(() => {
      onmessage = null;
      posted.length = 0;
      vi.stubGlobal("postMessage", (message: unknown) => posted.push(message));
      vi.stubGlobal("self", {
        set onmessage(handler: (event: { data: unknown }) => unknown) {
          onmessage = handler;
        },
        get onmessage() {
          return onmessage as (event: { data: unknown }) => unknown;
        },
      });
      registerWorkerModule(
        "m",
        moduleOf({ ...forms([]).event, ...forms([]).derivation }),
      );
    });

    afterEach(() => {
      getWorkerModuleRegistry().clear();
      vi.unstubAllGlobals();
    });

    const send = async (data: unknown) => {
      await onmessage?.({ data });
      await flush();
    };

    it("handleWorkerMessages({ predicates: predicates() }): a module's patch event and data derivations run", async () => {
      handleWorkerMessages({ predicates: predicates() });
      await send({ type: "INIT", config: { moduleNames: ["m"] } });
      expect(built).toHaveLength(1);
      const system = built[0];
      expect(hasFeature(system, predicates)).toBe(true);
      await send({ type: "START" });
      await send({ type: "DISPATCH", event: { type: "m::set", n: 5 } });
      expect(system.facts.m.n).toBe(5);
      expect(system.derive.m.label).toBe("n=5");
      await send({ type: "DESTROY" });
    });

    it("handleWorkerMessages() with a data-form module: INIT fails with featureMissing, no system", async () => {
      handleWorkerMessages();
      await send({ type: "INIT", config: { moduleNames: ["m"] } });
      expect(built).toHaveLength(0);
      expect(JSON.stringify(posted)).toContain("predicates is not configured");
    });
  });
});
