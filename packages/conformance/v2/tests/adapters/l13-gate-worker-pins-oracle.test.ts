// Ported from packages/core/src/adapters/__tests__/l13-gate-worker-pins-oracle.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, t } from "@directive-run/core";
import {
  handleWorkerMessages,
  registerWorkerModule,
} from "@directive-run/core/worker";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The L13 gate's /worker pins. The batch fold (a batched write posts one
// FACT_CHANGED per run of one key, with the run's first `prev` and last
// value) was pinned only by a core-next unit test. Row z (GATE-2 and GATE-3,
// approved: a pending settle() resolves at stop or destroy) shows through
// the protocol: SETTLE with a resolver in flight, then DESTROY, posts
// SETTLE_RESULT success: true at once on 2.0 and success: false after 5 s on
// 1.35 (the diff scenario "a worker's SETTLE with a resolver in flight, then
// DESTROY (row z through /worker)" and its two signed entries; 2.0's side:
// core-next l13-gate-rows "row z through /worker"). The cases here keep what
// both engines share and name the row.

type Posted = { type: string; [key: string]: unknown };

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function makeModule() {
  return createModule("folded", {
    schema: {
      facts: { n: t.number(), label: t.string(), go: t.boolean() },
      derivations: {},
      events: { burst: {} },
      requirements: { LOAD: {} },
    },
    init: (facts: any) => {
      facts.n = 1;
      facts.label = "start";
      facts.go = false;
    },
    events: {
      // n, n, label, n: three runs of one key.
      burst: (facts: any) => {
        facts.n = 10;
        facts.n = 11;
        facts.label = "mid";
        facts.n = 12;
      },
    },
    constraints: {
      load: { when: (facts: any) => facts.go, require: { type: "LOAD" } },
    },
    resolvers: {
      load: {
        requirement: "LOAD",
        resolve: async (_req: unknown, context: any) => {
          await wait(30);
          context.facts.go = false;
        },
      },
    },
  } as never);
}

describe("L13 gate pins: /worker", () => {
  let posted: Posted[];
  let onmessage: ((event: { data: unknown }) => unknown) | null;

  beforeEach(() => {
    posted = [];
    onmessage = null;
    vi.stubGlobal("postMessage", (message: Posted) => {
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
    // TODO(directive-2): the module registered here (`makeModule()`) cannot be checked; if it uses a data form (F13), pass `predicates: predicates()` from "@directive-run/core/predicates" to handleWorkerMessages, and if its code uses the dynamic members (F9), `dynamic: dynamic()` from "@directive-run/core/dynamic"
    registerWorkerModule("folded", makeModule());
    handleWorkerMessages();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const send = async (message: unknown) => {
    await onmessage?.({ data: message });
    await wait();
  };
  const boot = async () => {
    await send({ type: "INIT", config: { moduleNames: ["folded"] } });
    await send({ type: "START" });
    posted.length = 0;
  };
  const results = () => posted.filter((m) => m.type === "SETTLE_RESULT");

  it("a batched write folds each run of one key into one FACT_CHANGED: the run's first prev and its last value", async () => {
    await boot();
    await send({ type: "DISPATCH", event: { type: "folded::burst" } });

    expect(
      posted
        .filter((m) => m.type === "FACT_CHANGED")
        .map((m) => [m.key, m.value, m.prev]),
    ).toEqual([
      ["folded::n", 11, 1],
      ["folded::label", "mid", "start"],
      ["folded::n", 12, 11],
    ]);
  });

  it("SETTLE with nothing in flight posts SETTLE_RESULT success: true (row z)", async () => {
    await boot();
    await send({ type: "SETTLE", requestId: "s0" });

    expect(results()).toEqual([
      { type: "SETTLE_RESULT", requestId: "s0", success: true },
    ]);
  });

  it("SETTLE with a resolver in flight answers success: true once the resolver has finished (row z)", async () => {
    await boot();
    await send({ type: "SET_FACT", key: "folded::go", value: true });
    void onmessage?.({ data: { type: "SETTLE", requestId: "s1" } });
    await wait();
    expect(results()).toEqual([]);
    await wait(80);

    expect(results()).toEqual([
      { type: "SETTLE_RESULT", requestId: "s1", success: true },
    ]);
  });

  it("DESTROY after a SETTLE with a resolver in flight posts DESTROYED, and no SETTLE_RESULT says success: false in the next 100 ms (row z)", async () => {
    await boot();
    await send({ type: "SET_FACT", key: "folded::go", value: true });
    void onmessage?.({ data: { type: "SETTLE", requestId: "s2" } });
    await wait();
    await send({ type: "DESTROY" });
    await wait(100);

    expect(posted.map((m) => m.type)).toContain("DESTROYED");
    expect(results().filter((m) => m.success === false)).toEqual([]);
  });
});
