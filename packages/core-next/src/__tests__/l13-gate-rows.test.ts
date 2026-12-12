/**
 * The L13 gate: 2.0's side of the approved rows that show through an L13
 * subpath, and of the production-silent row.
 *
 * - Row (as) (L7) through /testing: a running batch is in flight, so
 *   `settleWithFakeTimers` with an advance that does nothing throws and
 *   `waitForIdle(30)` times out, where 1.35 returns at once.
 * - Row z (GATE-2, GATE-3) through /worker: SETTLE with a resolver in
 *   flight, then DESTROY, answers success: true at once, where 1.35 answers
 *   success: false after 5 s.
 * - Row (cf) ("Keep 2.0 silent in production (Recommended)", 2026-11-27): an
 *   unknown constraint id prints nothing in production, where 1.35 warns.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { batch } from "../batch.js";

type Any = any;
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("#is-development");
});

describe("row (as) through /testing", () => {
  const batched = async () => {
    const { createModule } = await import("../api/core.js");
    const { t } = await import("../api/schema-builders.js");
    const testing = await import("../utils/testing.js");
    const ts: Any = testing.createTestSystem({
      module: createModule("m", {
        schema: {
          facts: { go: t.boolean(), done: t.boolean() },
          requirements: { LOAD: {} },
        },
        init: (facts: Any) => {
          facts.go = false;
          facts.done = false;
        },
        constraints: {
          load: {
            when: (facts: Any) => facts.go && !facts.done,
            require: { type: "LOAD" },
          },
        },
        resolvers: {
          load: {
            requirement: "LOAD",
            batch: batch({ enabled: true, windowMs: 10 }),
            resolveBatch: async (_reqs: unknown, context: Any) => {
              await wait(60);
              context.facts.done = true;
            },
          },
        },
      } as Any),
    } as never);

    return { ts, settleWithFakeTimers: testing.settleWithFakeTimers };
  };

  it("settleWithFakeTimers throws while the batched handler runs", async () => {
    const { ts, settleWithFakeTimers } = await batched();
    ts.start();
    ts.facts.go = true;
    await wait(30);

    await expect(
      settleWithFakeTimers(ts, () => {}, { totalTime: 30 }),
    ).rejects.toThrow(
      "[Directive] settleWithFakeTimers did not settle after 30ms. 1 resolvers still inflight: load",
    );
    await wait(80);
    await settleWithFakeTimers(ts, () => {}, { totalTime: 30 });
    expect(ts.facts.done).toBe(true);
    ts.destroy();
  });

  it("waitForIdle(30) times out while the batched handler runs", async () => {
    const { ts } = await batched();
    ts.start();
    ts.facts.go = true;
    await wait(20);

    await expect(ts.waitForIdle(30)).rejects.toThrow(
      /^\[Directive\] waitForIdle timed out after 30ms\. 1 resolvers still inflight: /,
    );
    await wait(80);
    await ts.waitForIdle(30);
    expect(ts.facts.done).toBe(true);
    ts.destroy();
  });
});

describe("row z through /worker", () => {
  it("SETTLE with a resolver in flight, then DESTROY, answers success: true at once", async () => {
    const { createModule } = await import("../api/core.js");
    const { t } = await import("../api/schema-builders.js");
    const worker = await import("../adapters/worker.js");
    const posted: Any[] = [];
    let onmessage: ((event: { data: unknown }) => unknown) | null = null;
    vi.stubGlobal("postMessage", (message: Any) => {
      posted.push(message);
    });
    vi.stubGlobal("self", {
      set onmessage(handler: (event: { data: unknown }) => unknown) {
        onmessage = handler;
      },
      get onmessage() {
        return onmessage as (event: { data: unknown }) => unknown;
      },
    });
    worker.registerWorkerModule(
      "zw",
      createModule("zw", {
        schema: { facts: { go: t.boolean() }, requirements: { LOAD: {} } },
        init: (facts: Any) => {
          facts.go = false;
        },
        constraints: {
          load: { when: (facts: Any) => facts.go, require: { type: "LOAD" } },
        },
        resolvers: {
          load: {
            requirement: "LOAD",
            resolve: async (_req: unknown, context: Any) => {
              await wait(200);
              context.facts.go = false;
            },
          },
        },
      } as Any),
    );
    worker.handleWorkerMessages();
    const send = async (message: unknown) => {
      await (onmessage as Any)?.({ data: message });
      await wait();
    };
    await send({ type: "INIT", config: { moduleNames: ["zw"] } });
    await send({ type: "START" });
    await send({ type: "SET_FACT", key: "zw::go", value: true });
    void (onmessage as Any)?.({ data: { type: "SETTLE", requestId: "s1" } });
    await wait(10);
    expect(posted.filter((m) => m.type === "SETTLE_RESULT")).toEqual([]);
    await send({ type: "DESTROY" });

    expect(posted.filter((m) => m.type === "SETTLE_RESULT")).toEqual([
      { type: "SETTLE_RESULT", requestId: "s1", success: true },
    ]);
    worker.getWorkerModuleRegistry().clear();
  });
});

describe("row (cf): an unknown constraint id is silent in production", () => {
  it.each([
    ["development", true],
    ["production", false],
  ] as const)("with a constraint defined (%s)", async (_, development) => {
    vi.resetModules();
    vi.doMock("#is-development", () => ({ default: development }));
    const { createModule } = await import("../api/core.js");
    const { t } = await import("../api/schema-builders.js");
    const { createSystem } = await import("../api/system.js");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = createSystem({
      module: createModule("a", {
        schema: { facts: { count: t.number() }, requirements: { R: {} } },
        init: (f: Any) => {
          f.count = 0;
        },
        constraints: {
          big: { when: (f: Any) => f.count > 5, require: { type: "R" } },
        },
        resolvers: { r: { requirement: "R", resolve: async () => {} } },
      } as Any),
    } as Any) as Any;
    system.start();

    expect(system.constraints.disable("nope")).toBeUndefined();
    expect(system.constraints.isDisabled("nope")).toBe(false);
    expect(system.constraints.enable("nope")).toBeUndefined();
    expect(warn.mock.calls.map((call) => call[0])).toEqual(
      development
        ? [
            '[Directive] constraints.disable("nope") — no such constraint',
            '[Directive] constraints.enable("nope") — no such constraint',
          ]
        : [],
    );
    system.destroy();
  });
});
