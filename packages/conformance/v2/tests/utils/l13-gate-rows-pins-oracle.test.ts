// Ported from packages/core/src/utils/__tests__/l13-gate-rows-pins-oracle.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";
import {
  createTestSystem,
  settleWithFakeTimers,
} from "@directive-run/core/testing";
import { describe, expect, it } from "vitest";

// The L13 gate: row (as) (L7, approved "Approve (Recommended)", 2026-11-05:
// settle() and inspect() count a running batch) through /testing. While a
// batched resolver's handler runs, 1.35's inspect().inflight is empty and
// 2.0's lists the batch, so `settleWithFakeTimers(ts, noop, { totalTime: 30
// })` returns at once on 1.35 and throws "did not settle" on 2.0, and
// `waitForIdle(30)` resolves on 1.35 and times out on 2.0. The diff scenario
// "settleWithFakeTimers while a batched resolver's handler runs (row (as)
// through /testing)" and its signed entry hold the difference; 2.0's side is
// core-next l13-gate-rows "row (as) through /testing". The cases here keep
// what both engines share and name the row.

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function batched(): any {
  return createTestSystem({
    module: createModule("m", {
      schema: {
        facts: { go: t.boolean(), done: t.boolean() },
        derivations: {},
        events: {},
        requirements: { LOAD: {} },
      },
      init: (facts: any) => {
        facts.go = false;
        facts.done = false;
      },
      constraints: {
        load: {
          when: (facts: any) => facts.go && !facts.done,
          require: { type: "LOAD" },
        },
      },
      resolvers: {
        load: {
          requirement: "LOAD",
          batch: batch({ enabled: true, windowMs: 10 }),
          resolveBatch: async (_reqs: unknown, context: any) => {
            await wait(60);
            context.facts.done = true;
          },
        },
      },
    } as never),
  } as never);
}

describe("L13 gate pins: row (as) through /testing", () => {
  it("before the batch window closes nothing is in flight: settleWithFakeTimers and waitForIdle return (row (as))", async () => {
    const ts = batched();
    ts.start();
    ts.facts.go = true;
    await settleWithFakeTimers(ts, () => {}, { totalTime: 30 });
    await ts.waitForIdle(30);

    expect(ts.inspect().inflight).toEqual([]);
    expect(ts.facts.done).toBe(false);
    ts.destroy();
  });

  it("once the batched handler has finished, settleWithFakeTimers and waitForIdle return and the write is in (row (as))", async () => {
    const ts = batched();
    ts.start();
    ts.facts.go = true;
    await wait(150);
    await settleWithFakeTimers(ts, () => {}, { totalTime: 30 });
    await ts.waitForIdle(30);

    expect(ts.facts.done).toBe(true);
    expect(ts.inspect().inflight).toEqual([]);
    ts.destroy();
  });
});
