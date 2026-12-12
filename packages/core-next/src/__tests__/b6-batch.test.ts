/**
 * B6-5 of the feature-imports RFC: a resolver's batching as an import (F12).
 * `batch: batch({…})` from "@directive-run/core/batch" batches as 1.35's
 * `batch: { enabled: true, … }`; an enabled `batch:` that is not wrapped
 * throws featureMissing("batch") at createSystem and at a later
 * registration; `enabled: false`, undefined and no key never throw. The
 * window's semantics are the l7* tests', which pass their configs through
 * batch().
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dynamic } from "../api/dynamic.js";
import { FEATURE } from "../api/feature.js";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { batch } from "../batch.js";
import type {
  BatchConfig,
  DynamicResolverDef,
  ResolverDef,
  Schema,
  TypedResolver,
} from "../types/index.js";
import { createTestSystem } from "../utils/testing.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** One FETCH per id in `want`; `resolver` is the fetch resolver's rest. */
function moduleWith(resolver: Record<string, unknown> | undefined) {
  return createModule("m", {
    schema: {
      facts: { want: t.array<string>() },
      derivations: {},
      events: {},
      requirements: { FETCH: { id: t.string() } },
    },
    init: (f: any) => {
      f.want = [];
    },
    constraints: {
      fetch: {
        when: (f: any) => f.want.length > 0,
        require: (f: any) =>
          f.want.map((id: string) => ({ type: "FETCH", id })),
      },
    },
    resolvers: resolver
      ? { fetch: { requirement: "FETCH", key: (r: any) => r.id, ...resolver } }
      : {},
  } as never);
}

/** Runs ids a, b, c through `batchValue`; returns the calls and the hook log. */
async function run(batchValue: unknown) {
  const calls: string[][] = [];
  const log: string[] = [];
  const t0 = Date.now();
  const system = createSystem({
    module: moduleWith({
      batch: batchValue,
      resolve: async (req: { id: string }) => {
        calls.push([req.id]);
      },
      resolveBatch: async (reqs: Array<{ id: string }>) => {
        calls.push(reqs.map((r) => r.id));
      },
    }),
    plugins: [
      {
        name: "rec",
        onResolverStart: (_r: string, req: { id: string }) =>
          log.push(`start ${req.id} @${Date.now() - t0}`),
        onResolverComplete: (_r: string, req: { id: string }) =>
          log.push(`complete ${req.id} @${Date.now() - t0}`),
      },
    ],
  } as never) as any;
  system.start();
  system.facts.want = ["a", "b"];
  await advance(5);
  system.facts.want = ["a", "b", "c"];
  await advance(200);
  system.destroy();

  return { calls, log };
}

const missing = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error as Error & { code?: string; feature?: string; by?: string };
  }
  throw new Error("expected featureMissing");
};

describe("batch() (a): batches as 1.35's enabled batch did", () => {
  it("one call per window, at windowMs from the first add, hooks per requirement", async () => {
    const { calls, log } = await run(batch({ enabled: true, windowMs: 20 }));
    expect(calls).toEqual([["a", "b", "c"]]);
    expect(log).toEqual(["complete a @20", "complete b @20", "complete c @20"]);
  });

  it("maxSize flushes at once; the rest wait for the window", async () => {
    const { calls } = await run(
      batch({ enabled: true, windowMs: 20, maxSize: 2 }),
    );
    expect(calls).toEqual([["a", "b"], ["c"]]);
  });

  it("enabled defaults to true and windowMs to 50 (1.35's default)", async () => {
    const value = batch();
    expect(value).toMatchObject({ enabled: true, windowMs: 50 });
    expect(value[FEATURE]).toBe("batch");
    const { calls, log } = await run(batch({ maxSize: 10 }));
    expect(calls).toEqual([["a", "b", "c"]]);
    expect(log[0]).toBe("complete a @50");
  });

  it("timeoutMs times the batch out as 1.35's batch.timeoutMs", async () => {
    const errors: string[] = [];
    const system = createSystem({
      module: moduleWith({
        batch: batch({ windowMs: 5, timeoutMs: 10 }),
        resolveBatch: () => new Promise(() => {}),
      }),
      plugins: [
        {
          name: "rec",
          onResolverError: (_r: string, _req: unknown, error: Error) =>
            errors.push(error.message),
        },
      ],
    } as never) as any;
    system.start();
    system.facts.want = ["a"];
    await advance(50);
    expect(errors).toEqual(['Batch resolver "fetch" timed out after 10ms']);
    system.destroy();
  });

  it("batch({ enabled: false }) does not batch: each requirement runs alone", async () => {
    const { calls } = await run(batch({ enabled: false, windowMs: 20 }));
    expect(calls).toEqual([["a"], ["b"], ["c"]]);
  });
});

describe("an unwrapped enabled batch (b) throws featureMissing at createSystem", () => {
  it("single module: the code, the slot, the resolver and the import", () => {
    const error = missing(() =>
      createSystem({
        module: moduleWith({
          batch: { enabled: true, windowMs: 10 },
          resolveBatch: async () => {},
        }),
      } as never),
    );
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.feature).toBe("batch");
    expect(error.by).toBe('resolver "fetch"');
    expect(error.message).toBe(
      '[Directive] batch is not configured: wrap the `batch:` value in batch() from "@directive-run/core/batch" (resolver "fetch" needs it).',
    );
  });

  it("namespaced modules: the same error, naming the namespaced resolver", () => {
    const error = missing(() =>
      createSystem({
        modules: {
          a: moduleWith({
            batch: { enabled: true },
            resolveBatch: async () => {},
          }),
        },
      } as never),
    );
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.feature).toBe("batch");
    expect(error.by).toMatch(/^resolver "a.*fetch"$/);
  });

  it("an object that only looks like the feature (no FEATURE key) throws", () => {
    expect(
      missing(() =>
        createSystem({
          module: moduleWith({
            batch: { enabled: true, windowMs: 1, install: () => {} },
            resolveBatch: async () => {},
          }),
        } as never),
      ).code,
    ).toBe(FEATURE_MISSING);
  });
});

describe("no batching needs no feature (c)", () => {
  it.each([
    ["enabled: false", { batch: { enabled: false, windowMs: 10 } }],
    ["batch: undefined", { batch: undefined }],
    ["no batch key", {}],
  ])("%s never throws and runs each requirement alone", async (_name, rest) => {
    const calls: string[][] = [];
    const system = createSystem({
      module: moduleWith({
        ...rest,
        resolve: async (req: { id: string }) => {
          calls.push([req.id]);
        },
      }),
    } as never) as any;
    system.start();
    system.facts.want = ["a", "b"];
    await advance(100);
    expect(calls).toEqual([["a"], ["b"]]);
    system.destroy();
  });
});

describe("batch() is idempotent (d)", () => {
  it("batch(batch(x)) holds batch(x)'s config and batches the same", async () => {
    const once = batch({ windowMs: 20, maxSize: 2 });
    const twice = batch(once);
    expect({ ...twice }).toEqual({ ...once });
    expect(twice[FEATURE]).toBe("batch");
    expect((await run(twice)).calls).toEqual((await run(once)).calls);
    expect(batch(batch({ enabled: false })).enabled).toBe(false);
  });
});

describe("resolvers registered later get the same check (e)", () => {
  const started = () => {
    const system = createSystem({
      dynamic: dynamic(),
      module: moduleWith(undefined),
    } as never) as any;
    system.start();

    return system;
  };

  it("resolvers.register: unwrapped throws and registers nothing; wrapped installs batching", async () => {
    const system = started();
    const error = missing(() =>
      system.resolvers.register("late", {
        requirement: "FETCH",
        batch: { enabled: true, windowMs: 10 },
        resolveBatch: async () => {},
      }),
    );
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.by).toBe('resolver "late"');
    expect(system.resolvers.isDynamic("late")).toBe(false);

    // No batched resolver at createSystem: the batching part comes with the
    // first batch() registered, and the resolvers pick it up then.
    const calls: string[][] = [];
    system.resolvers.register("late", {
      requirement: "FETCH",
      key: (r: any) => r.id,
      batch: batch({ windowMs: 10 }),
      resolveBatch: async (reqs: Array<{ id: string }>) => {
        calls.push(reqs.map((r) => r.id));
      },
    });
    system.facts.want = ["a", "b"];
    await advance(50);
    expect(calls).toEqual([["a", "b"]]);
    system.destroy();
  });

  it("resolvers.assign: an unwrapped enabled batch throws; enabled: false does not", () => {
    const system = started();
    system.resolvers.register("late", {
      requirement: "FETCH",
      resolve: async () => {},
    });
    expect(
      missing(() =>
        system.resolvers.assign("late", {
          requirement: "FETCH",
          batch: { enabled: true },
          resolveBatch: async () => {},
        }),
      ).code,
    ).toBe(FEATURE_MISSING);
    expect(() =>
      system.resolvers.assign("late", {
        requirement: "FETCH",
        batch: { enabled: false },
        resolve: async () => {},
      }),
    ).not.toThrow();
    system.destroy();
  });

  it("registerModule: an unwrapped batch throws before anything registers; wrapped batches", async () => {
    const system = started();
    const late = (value: unknown, calls: string[][]) =>
      createModule("late", {
        schema: {
          facts: { more: t.array<string>() },
          derivations: {},
          events: {},
          requirements: { MORE: { id: t.string() } },
        },
        init: (f: any) => {
          f.more = [];
        },
        constraints: {
          more: {
            when: (f: any) => f.more.length > 0,
            require: (f: any) =>
              f.more.map((id: string) => ({ type: "MORE", id })),
          },
        },
        resolvers: {
          more: {
            requirement: "MORE",
            key: (r: any) => r.id,
            batch: value,
            resolveBatch: async (reqs: Array<{ id: string }>) => {
              calls.push(reqs.map((r) => r.id));
            },
          },
        },
      } as never);
    const calls: string[][] = [];
    const error = missing(() =>
      system.registerModule(late({ enabled: true }, calls)),
    );
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.by).toBe('resolver "more"');
    expect("more" in system.facts).toBe(false);

    system.registerModule(late(batch({ windowMs: 10 }), calls));
    system.facts.more = ["x", "y"];
    await advance(50);
    expect(calls).toEqual([["x", "y"]]);
    system.destroy();
  });
});

describe("internal consumers pass batch() through (h)", () => {
  const resolver = (calls: string[][]) => ({
    batch: batch({ windowMs: 10 }),
    resolveBatch: async (reqs: Array<{ id: string }>) => {
      calls.push(reqs.map((r) => r.id));
    },
  });

  it("namespaced modules: the flattened resolver keeps the feature and batches", async () => {
    const calls: string[][] = [];
    const system = createSystem({
      modules: { a: moduleWith(resolver(calls)) },
    } as never) as any;
    system.start();
    system.facts.a.want = ["x", "y"];
    await advance(50);
    expect(calls).toEqual([["x", "y"]]);
    system.destroy();
  });

  it("createTestSystem: a batch() resolver batches; an unwrapped one throws", async () => {
    const calls: string[][] = [];
    const system = createTestSystem({
      module: moduleWith(resolver(calls)),
    } as never) as any;
    system.start();
    system.facts.want = ["x", "y"];
    await advance(50);
    expect(calls).toEqual([["x", "y"]]);
    system.destroy();
    expect(
      missing(() =>
        createTestSystem({
          module: moduleWith({
            batch: { enabled: true },
            resolveBatch: async () => {},
          }),
        } as never),
      ).code,
    ).toBe(FEATURE_MISSING);
  });
});

describe("the resolver types require batch() for an enabled batch (B6-5 review)", () => {
  // A typed `batch:` admits batch(…), a disabled config and undefined; 1.35's
  // plain enabled config is a type error as it is a runtime featureMissing.
  // `pnpm typecheck` checks each @ts-expect-error below.
  type Def = ResolverDef<Schema>["batch"];
  type Typed = TypedResolver<Schema>["batch"];
  type Dynamic = DynamicResolverDef["batch"];

  it("each resolver type: batch(), enabled: false and undefined type-check", () => {
    const wrapped: [Def, Typed, Dynamic] = [
      batch({ windowMs: 10 }),
      batch(),
      batch({ enabled: false }),
    ];
    const off: [Def, Typed, Dynamic] = [
      { enabled: false },
      { enabled: false, windowMs: 10 },
      undefined,
    ];
    expect(wrapped.every((value) => value && FEATURE in value)).toBe(true);
    expect(off.every((value) => !value?.enabled)).toBe(true);
  });

  it("each resolver type: an unwrapped enabled config is a type error", () => {
    // @ts-expect-error 1.35's `{ enabled: true }`: wrap it in batch()
    const def: Def = { enabled: true, windowMs: 10 };
    // @ts-expect-error 1.35's `{ enabled: true }`: wrap it in batch()
    const typed: Typed = { enabled: true, windowMs: 10 };
    // @ts-expect-error 1.35's `{ enabled: true }`: wrap it in batch()
    const dynamic: Dynamic = { enabled: true, windowMs: 10 };
    const config: BatchConfig = { enabled: true, windowMs: 10 };
    // @ts-expect-error a 1.35 BatchConfig value: wrap it in batch()
    const fromConfig: Def = config;
    expect([def, typed, dynamic, fromConfig]).toHaveLength(4);
  });

  it("createModule: a typed resolver's unwrapped enabled batch is a type error and throws", () => {
    const schema = {
      facts: { n: t.number() },
      derivations: {},
      events: {},
      requirements: { LOAD: { id: t.string() } },
    };
    const wrapped = createModule("w", {
      schema,
      init: (f) => {
        f.n = 0;
      },
      resolvers: {
        load: {
          requirement: "LOAD",
          batch: batch({ windowMs: 10 }),
          resolveBatch: async () => {},
        },
      },
    });
    expect(() => createSystem({ module: wrapped })).not.toThrow();
    const error = missing(() =>
      createSystem({
        module: createModule("u", {
          schema,
          init: (f) => {
            f.n = 0;
          },
          resolvers: {
            load: {
              requirement: "LOAD",
              // @ts-expect-error 1.35's `{ enabled: true }`: wrap it in batch()
              batch: { enabled: true, windowMs: 10 },
              resolveBatch: async () => {},
            },
          },
        }),
      }),
    );
    expect(error.code).toBe(FEATURE_MISSING);
  });
});
