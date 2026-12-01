/**
 * The L13 gate's signed entries, each in its narrowest form: the scenario as
 * written is fully explained, and a nearby shape of it, run under the same
 * name, still fails.
 *
 * - Row (as) through /testing: the entry names the one `settleWithFakeTimers`
 *   outcome for a 30 ms total; the same call with a 20 ms total (another
 *   message) is not covered.
 * - Row z through /worker: the entries name 2.0's SETTLE_RESULT at DESTROY
 *   and 1.35's after the default 5 s; a SETTLE with its own 1 s timeout
 *   (another step, another message) is not covered.
 * - The 13 approved /internals removals (U16): each entry names one removed
 *   name; a 14th name missing on 2.0 only is not covered.
 */
import { describe, expect, it } from "vitest";
import { type ScenarioDef, runScenario } from "../scenario.js";
import {
  type Shape,
  asThroughTesting,
  zThroughWorker,
} from "../scenarios/l13-gate-shapes.js";

const def = (shape: Shape): ScenarioDef => ({ ...shape, layer: "L13" });

const REMOVED = [
  "createConstraintsManager",
  "createDerivationsManager",
  "createEngine",
  "createErrorBoundaryManager",
  "createPluginManager",
  "createResolversManager",
  "createRetryLaterManager",
  "createSourcesManager",
  "getCurrentDeps",
  "isTracking",
  "trackAccess",
  "withTracking",
  "withoutTracking",
];

/** U16's /internals records, optionally hiding one more name on 2.0 only. */
const internals = (alsoHide?: string): ScenarioDef => ({
  name: "every export of the seven entries, by name and kind (U16)",
  layer: "L13",
  build: ({ core: { createModule, t } }) => ({
    module: createModule("m", {
      schema: { facts: { n: t.number() }, derivations: {}, events: {} },
      init: (facts: any) => {
        facts.n = 0;
      },
    } as any),
  }),
  steps: [
    {
      op: "run",
      label: "list exports",
      fn: (_s, { entries, external }) => {
        const entry = entries["./internals"] ?? {};
        // 2.0 is the engine without 1.35's createEngine export.
        const isNext = entry.createEngine === undefined;
        for (const name of Object.keys(entry).sort()) {
          if (isNext && name === alsoHide) {
            continue;
          }
          external([`./internals ${name}`, typeof entry[name], []]);
        }
      },
    },
  ],
});

describe("the L13 gate's entries are narrow", () => {
  it("the shapes carry the names the scenario file writes out", () => {
    expect(asThroughTesting().name).toBe(
      "settleWithFakeTimers while a batched resolver's handler runs (row (as) through /testing)",
    );
    expect(zThroughWorker().name).toBe(
      "a worker's SETTLE with a resolver in flight, then DESTROY (row z through /worker)",
    );
  });

  it("row (as) through /testing: the 30 ms shape is explained by its one entry", async () => {
    const result = await runScenario(def(asThroughTesting()));

    expect(result.unexplained).toEqual([]);
    expect(result.used).toEqual(["l13-as-testing-settle-with-fake-timers"]);
  });

  it("row (as) through /testing: the same call with a 20 ms total still fails", async () => {
    const result = await runScenario(def(asThroughTesting(20)));

    expect(result.ok).toBe(false);
    expect(result.unexplained).toHaveLength(1);
    expect(result.used).toEqual([]);
  });

  it("row z through /worker: SETTLE then DESTROY is explained by its two entries", async () => {
    const result = await runScenario(def(zThroughWorker()));

    expect(result.unexplained).toEqual([]);
    expect([...result.used].sort()).toEqual([
      "l13-z-worker-settle-result-at-destroy-extra",
      "l13-z-worker-settle-result-timeout-missing",
    ]);
  });

  it("row z through /worker: a SETTLE with its own 1 s timeout still fails", async () => {
    const result = await runScenario(def(zThroughWorker({ timeout: 1000 })));

    expect(result.ok).toBe(false);
    expect(result.unexplained.length).toBeGreaterThan(0);
    expect(result.used).not.toContain(
      "l13-z-worker-settle-result-timeout-missing",
    );
  });

  it("U16: the 13 approved /internals removals are explained, one entry each", async () => {
    const result = await runScenario(internals());

    expect(result.unexplained).toEqual([]);
    expect([...result.used].sort()).toEqual(
      REMOVED.map((n) => `l13-u16-internals-${n}-removed-missing`).sort(),
    );
  });

  it("U16: a 14th name missing on 2.0 still fails", async () => {
    const result = await runScenario(internals("safeStringify"));

    expect(result.ok).toBe(false);
    expect(result.unexplained).toHaveLength(1);
    expect(result.unexplained[0]?.kind).toBe("./internals safeStringify");
  });
});
