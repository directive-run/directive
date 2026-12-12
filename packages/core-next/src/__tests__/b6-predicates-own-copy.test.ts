/**
 * B6-7 follow-up: predicates() compiles a constraint's data `when` into the
 * system's own copy of the definition, never into the caller's module.
 * Before, the compile wrote the function (and cleared `deps` and `async`)
 * onto the definition object the caller passed. The next system built from
 * the same module then saw a function `when`: without predicates() it no
 * longer threw featureMissing("predicates") (so the result depended on the
 * order systems were built in), and with predicates() it skipped the compile
 * (no `whenSpec` in inspect(), no development warnings). Each test builds
 * systems in a stated order from one module object.
 *
 * Imports are the public entries only, so the same file runs on the built
 * dist with those three specifiers aliased.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dynamic } from "../dynamic.js";
import { createModule, createSystem, t } from "../index.js";
import { inspect } from "../inspect.js";
import { predicates } from "../predicates.js";

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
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

const WHEN = { n: { $gte: 2 } };

/** One module whose constraint `high` has a data `when` (and deps, async). */
const moduleOf = (calls: string[], id = "m") =>
  createModule(id, {
    schema: {
      facts: { n: t.number() },
      requirements: { HIT: {} },
    },
    init: (f: any) => {
      f.n = 0;
    },
    constraints: {
      high: {
        when: WHEN,
        // Ignored by a data `when` (with a development warning each).
        deps: ["n"],
        async: true,
        require: { type: "HIT" },
      },
    },
    resolvers: {
      hit: {
        requirement: "HIT",
        resolve: async () => void calls.push(id),
      },
    },
  } as never);

const missing = (error: any) =>
  expect(error).toMatchObject({
    code: "E_FEATURE_MISSING",
    feature: "predicates",
  });

/** The definition the caller wrote is as written. */
const untouched = (def: any) => {
  expect(def.when).toBe(WHEN);
  expect(def.deps).toEqual(["n"]);
  expect(def.async).toBe(true);
};

const single = (mod: any, withPredicates: boolean) =>
  createSystem({
    module: mod,
    inspect: inspect(),
    ...(withPredicates ? { predicates: predicates() } : {}),
  } as never) as any;

const namespaced = (mod: any, withPredicates: boolean) =>
  createSystem({
    modules: { a: mod },
    inspect: inspect(),
    ...(withPredicates ? { predicates: predicates() } : {}),
  } as never) as any;

/** n = 3 in `system`: its own constraint fires, and only its own. */
const fires = async (system: any, others: any[], calls: string[]) => {
  system.start();
  for (const other of others) {
    other.start();
  }
  if (system.facts.a) {
    system.facts.a.n = 3;
  } else {
    system.facts.n = 3;
  }
  await system.settle();
  for (const other of others) {
    await other.settle();
  }
  expect(calls).toHaveLength(1);
};

describe.each([
  ["single module", single, WHEN],
  ["namespaced", namespaced, { "a::n": WHEN.n }],
])("%s: one module object, several systems", (_, build, spec) => {
  it("with predicates() first, a later system without it still throws featureMissing", () => {
    const calls: string[] = [];
    const mod: any = moduleOf(calls);
    const first = build(mod, true);
    missing(thrown(() => build(mod, false)));
    untouched(mod.constraints.high);
    first.destroy();
  });

  it("without predicates() first (throws), a later system with it compiles and runs", async () => {
    const calls: string[] = [];
    const mod: any = moduleOf(calls);
    missing(thrown(() => build(mod, false)));
    const system = build(mod, true);
    untouched(mod.constraints.high);
    await fires(system, [], calls);
    expect(calls).toEqual(["m"]);
    system.destroy();
  });

  it("two systems with predicates() each compile, warn and evaluate on their own", async () => {
    const calls: string[] = [];
    const mod: any = moduleOf(calls);
    const a = build(mod, true);
    const warned = warn.mock.calls.length;
    const b = build(mod, true);
    // The development warnings (deps and async ignored) once per system.
    expect(warn.mock.calls.length).toBe(warned * 2);
    untouched(mod.constraints.high);
    for (const system of [a, b]) {
      const c = system.inspect().constraints[0];
      expect(c.whenSpec).toEqual(spec);
    }
    await fires(b, [a], calls);
    expect(b.inspect().constraints[0].active).toBe(true);
    expect(a.inspect().constraints[0].active).toBe(false);
    a.destroy();
    b.destroy();
  });
});

describe("a definition registered later, shared by two systems", () => {
  const base = () =>
    createModule("m", {
      schema: { facts: { n: t.number() }, requirements: { HIT: {} } },
      init: (f: any) => {
        f.n = 0;
      },
      resolvers: { hit: { requirement: "HIT", resolve: async () => {} } },
    } as never);
  const def = () => ({ when: { n: { $gte: 2 } }, require: { type: "HIT" } });

  it("registered with predicates() first, a system without it still throws", () => {
    const shared: any = def();
    const spec = shared.when;
    const a: any = createSystem({
      module: base(),
      predicates: predicates(),
      dynamic: dynamic(),
    } as never);
    a.constraints.register("high", shared);
    const b: any = createSystem({
      module: base(),
      dynamic: dynamic(),
    } as never);
    missing(thrown(() => b.constraints.register("high", shared)));
    expect(shared.when).toBe(spec);
    a.destroy();
    b.destroy();
  });
});
