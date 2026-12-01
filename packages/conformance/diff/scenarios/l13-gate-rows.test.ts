/**
 * The L13 gate: approved rows that show through an L13 subpath. Row (as)
 * (L7: settle() and inspect() count a running batch) through /testing's
 * `settleWithFakeTimers`, and row z (GATE-2 and GATE-3: a pending settle
 * resolves at stop or destroy) through the worker's SETTLE and DESTROY
 * messages. Each difference has a signed entry naming its record; the
 * self-test diff/self/l13-gate.test.ts shows a nearby shape still fails.
 */

import { scenario, suite } from "../scenario.js";
import { asThroughTesting, zThroughWorker } from "./l13-gate-shapes.js";

// The titles are written out (the census reads them from the source); the
// self-test checks each is its shape's name.
const as = asThroughTesting();
const z = zThroughWorker();

suite("L13 gate rows", () => {
  scenario(
    "settleWithFakeTimers while a batched resolver's handler runs (row (as) through /testing)",
    as.build,
    as.steps,
  );

  scenario(
    "a worker's SETTLE with a resolver in flight, then DESTROY (row z through /worker)",
    z.build,
    z.steps,
  );
});
