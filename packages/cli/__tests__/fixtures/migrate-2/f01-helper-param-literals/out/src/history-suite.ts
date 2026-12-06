import { createSystem } from "@directive-run/core";
import { history as historyFeature } from "@directive-run/core/history";
import { trace as traceFeature } from "@directive-run/core/trace";
import { expect, it } from "vitest";
import { counter } from "./counter";

/** A started system with history. */
async function begin(history: unknown = historyFeature()) {
  const system = createSystem({
    module: counter,
    history,
  } as never) as any;
  system.start();

  return system;
}

const traced = (trace?: unknown) => createSystem({ module: counter, trace });

function historyOn(options: object): boolean {
  const system = createSystem({
    module: counter,
    ...options,
  } as never) as any;

  return system.history !== null;
}

it("starts with history", async () => {
  await begin();
  await begin(historyFeature({ maxSnapshots: 2 }));
  await begin(false);
  traced(traceFeature());
  traced();
});

it("reads history", () => {
  expect(historyOn({})).toBe(false);
  expect(historyOn({ history: historyFeature() })).toBe(true);
  expect(historyOn({ history: historyFeature({ maxSnapshots: 3 }) })).toBe(true);
});
