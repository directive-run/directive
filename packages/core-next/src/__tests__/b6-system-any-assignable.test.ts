/**
 * 1.35 parity: a concrete system is assignable to `SingleModuleSystem<any>`,
 * `SingleModuleSystem<any, any>` and the generic form, which the adapters
 * (react, vue, svelte, solid, lit) take as their hook parameter. A module
 * event with a payload broke it on 2.0's types: with `S = any` the `events`
 * member distributed into a union that `(payload: { name: string }) => void`
 * is not assignable to (src/types/composition.ts, `SingleModuleEvents`).
 *
 * The concrete typing does not loosen: a wrong payload and an unconfigured
 * feature member stay compile errors. The type tests are checked by
 * `pnpm typecheck`; the `it` bodies also run the dispatches.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import type {
  ModuleSchema,
  ModulesMap,
  NamespacedSystem,
  SingleModuleSystem,
} from "../index.js";

const named = () =>
  createModule("named", {
    schema: {
      facts: { n: t.number(), name: t.string() },
      derivations: {},
      events: { bump: {}, setName: { name: t.string() } },
      requirements: {},
    },
    init: (facts) => {
      facts.n = 0;
      facts.name = "";
    },
    events: {
      bump: (facts) => {
        facts.n += 1;
      },
      setName: (facts, { name }: { name: string }) => {
        facts.name = name;
      },
    },
  });

declare function takeAny(system: SingleModuleSystem<any>): void;
declare function takeAnyAny(system: SingleModuleSystem<any, any>): void;
declare function takeGeneric<S extends ModuleSchema>(
  system: SingleModuleSystem<S>,
): S;
declare function takeGenericAny<S extends ModuleSchema>(
  system: SingleModuleSystem<S, any>,
): S;
declare function takeNamespacedAny(system: NamespacedSystem<any>): void;
declare function takeNamespacedGeneric<M extends ModulesMap>(
  system: NamespacedSystem<M>,
): M;

describe("a concrete system with payload events is assignable to the any forms", () => {
  it("single-module: <any>, <any, any> and generic", () => {
    const system = createSystem({ module: named() });
    expectTypeOf(system).toMatchTypeOf<SingleModuleSystem<any>>();
    expectTypeOf(system).toMatchTypeOf<SingleModuleSystem<any, any>>();
    // Never called: `pnpm typecheck` checks the argument types.
    const uses = () => {
      takeAny(system);
      takeAnyAny(system);
      takeGeneric(system);
      takeGenericAny(system);
    };
    expect(typeof uses).toBe("function");

    system.start();
    system.events.bump();
    system.events.setName({ name: "x" });
    expect(system.facts.n).toBe(1);
    expect(system.facts.name).toBe("x");
    system.destroy();
  });

  it("namespaced: <any>, <any, any> and generic", () => {
    const system = createSystem({ modules: { a: named(), b: named() } });
    expectTypeOf(system).toMatchTypeOf<NamespacedSystem<any>>();
    expectTypeOf(system).toMatchTypeOf<NamespacedSystem<any, any>>();
    const uses = () => {
      takeNamespacedAny(system);
      takeNamespacedGeneric(system);
    };
    expect(typeof uses).toBe("function");
  });

  it("concrete payload typing does not loosen", () => {
    const system = createSystem({ module: named() });
    const ns = createSystem({ modules: { a: named() } });
    // Never called: `pnpm typecheck` checks each @ts-expect-error below.
    const uses = () => {
      system.events.bump();
      system.events.setName({ name: "ok" });
      // @ts-expect-error `name` is required
      system.events.setName({});
      // @ts-expect-error `name` is a string
      system.events.setName({ name: 1 });
      // @ts-expect-error setName takes a payload
      system.events.setName();
      // @ts-expect-error no such event
      system.events.missing();
      ns.events.a.bump();
      // @ts-expect-error `name` is required
      ns.events.a.setName({});
      // @ts-expect-error pass history() from "@directive-run/core/history"
      system.history.goBack();
      // @ts-expect-error pass inspect() from "@directive-run/core/inspect"
      system.inspect();
    };
    expect(typeof uses).toBe("function");
  });
});
