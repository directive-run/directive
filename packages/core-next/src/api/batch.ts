/**
 * Batch resolvers (L7a), as a feature import since B6-5 (F12): a resolver's
 * `batch: batch({ windowMs, maxSize, timeoutMs })` from
 * `@directive-run/core/batch` is 1.35's `batch: { enabled: true, … }`. The
 * wrapped value carries this part; `createSystem` (and a resolver or module
 * registered later) installs it at the first enabled one, and an enabled
 * `batch:` that is not wrapped throws featureMissing("batch") there
 * (feature.ts `batchDefs`). A system with no batched resolver carries none of
 * this; `createSystemCore` and the floor go without it, and their resolvers
 * leave a batched requirement unmet.
 *
 * - The window: one queue per definition. `windowMs` (default 50) runs it,
 *   so does reaching `maxSize`, or 10,000 with none (1.35's cap), and so
 *   does `settle()`, at its start and at each settled change while it
 *   waits (1.35's processBatches). The timer is on the kernel clock.
 * - A batch run is the resolvers' Run with `reqs_`: one stamp (own-write
 *   satisfaction and binding work on it as on a single run), L2's retry
 *   loop, timeout, abort and outcome mark. The handler's sync start runs in
 *   one store batch. `resolveBatch` completes each requirement on return;
 *   `resolveBatchWithResults` reports each item on its own, with 1.35's
 *   count check and "Batch item failed". The binding compares each key with
 *   the last baseline that read it (W5).
 * - Retracting a queued requirement takes it out of the queue and cancels
 *   it. stop() cancels the queued ones, then the running batches.
 *
 * Three owner-approved changes from 1.35 (L7 RFC, 2026-11-05):
 * - (ap) the window starts at the first add to an empty queue and does not
 *   move (1.35 restarts it on every add);
 * - (as) a running batch is in flight: `settle()`, the settled notification
 *   and `inspect()` count it (1.35's settle() resolves while it runs);
 * - (at) with only `resolve()`, each requirement starts as an ordinary
 *   single run when the window closes (1.35 runs it on a private
 *   controller that retraction, stop() and settle() cannot reach).
 *
 * L7b, approved at GATE-1 (quirks g, h, i, k) and on 2026-11-05 ((aq), (ar)):
 * - quirk g, (aq): retracting one requirement of a running batch cancels it
 *   alone, the hook given the whole requirement (resolvers.ts);
 * - quirks h and i, (ar): failed with-results items retry under the batch's
 *   policy, as a smaller call holding only them, and each reports its error
 *   once, after its last attempt; the ones that succeeded complete at once
 *   (1.35 reruns an all-failed batch at once, erroring each item on every
 *   attempt, and never retries a partly failed one);
 * - quirk k: a mixed-source batch is bound to the union of its
 *   requirements' `abortOn` keys (resolvers.ts; 1.35 binds it to none).
 */

import type { BatchConfig } from "../types/index.js";
import type { SystemContext, SystemPart } from "./core.js";
import { FEATURE, type Feature } from "./feature.js";
import type { RequirementWithId } from "./requirements.js";
import type { BatchHost, Batcher, ResolverDef, Run } from "./resolvers.js";
import { withTimeout } from "./timeout.js";

type Baseline = ReadonlyMap<string, unknown> | undefined;

interface Queue {
  /**
   * Each requirement once, by id, with the baseline of its latest add, in
   * add order: one added again while it waits moves to the end.
   */
  reqs_: Map<string, [RequirementWithId, Baseline]>;
  /** The window's timer, 0 when the queue is empty. */
  timer_: number;
}

export const withBatch: SystemPart = (context) => {
  const defs = (context.module.resolvers ?? {}) as Record<string, ResolverDef>;
  if (Object.values(defs).some((def) => def?.batch?.enabled)) {
    context.batch_ = build(context, defs);

    return;
  }
  // L10: a batched resolver registered later builds the window at its first
  // requirement; until then nothing runs.
  context.batch_ = (host) => {
    let real: Batcher | undefined;

    return {
      add_: (...args) => (real ??= build(context, defs)(host)).add_(...args),
      drop_: (...args) => real?.drop_(...args),
      queued_: (busy) => !!real?.queued_(busy),
    };
  };
};

const build = (
  context: SystemContext,
  defs: Record<string, ResolverDef>,
): ((host: BatchHost) => Batcher) => {
  const { kernel, store } = context;
  const { clock } = kernel;
  const queues = new Map<string, Queue>();
  /**
   * Batch runs out of flight whose end has not yet told settle(): it waits
   * for them, so the pass a "retry" boundary owes still runs before it
   * returns ((as)).
   */
  let ending = 0;
  let host: BatchHost;
  // settle() runs every queue at its start, and again at each settled
  // change while it waits (1.35's processBatches).
  kernel.define("batch", () => {
    for (const id of queues.keys()) {
      flush(id);
    }
  });

  /**
   * 1.35's executeBatchAttempt, with executeAllOrNothing or
   * executeWithResults: the handler's sync start in one store batch, then
   * the outcomes. Each requirement is one; the run's mark is set first, so
   * a stop() from a hook cancels nothing more (row t). Failed items throw
   * (quirks h and i). Two ticks on every exit, either handler: 1.35's
   * batch errors and passes land at one depth for both (measured).
   */
  async function call(def: ResolverDef, run: Run, ctx: object) {
    const reqs = run.reqs_!;
    const name = run.resolver_;
    const many = def.resolveBatchWithResults;
    const ms = def.batch!.timeoutMs ?? def.timeout;
    // This attempt's item errors, for the run's one report.
    const errors = (run.errors_ = new Map());
    try {
      let pending: unknown;
      store.batch(() => {
        pending = (many ?? def.resolveBatch!)(
          reqs.map((req) => req.requirement),
          ctx,
        );
      });
      const results = (await (async () =>
        (ms as number) > 0
          ? withTimeout(
              clock,
              pending,
              ms!,
              `Batch resolver "${name}" timed out after ${ms}ms`,
            )
          : pending)()) as Array<{ success: boolean; error?: Error }>;
      // Canceled or superseded: that was its one outcome.
      if (run.controller_.signal.aborted) {
        return;
      }
      if (many && results.length !== reqs.length) {
        throw new Error(
          `[Directive] Batch resolver "${name}" returned ${results.length} results but expected ${reqs.length}. Results array must match input order.`,
        );
      }
      // One retracted or superseded meanwhile reported its cancel (g, au).
      const done = reqs.filter(
        (req, i) =>
          run.reqs_!.includes(req) &&
          (!many ||
            results[i]!.success ||
            !errors.set(
              req,
              results[i]!.error ?? new Error("Batch item failed"),
            )),
      );
      // With attempts left, the failed ones retry (quirks h and i); on the
      // last, each one still in it reports here, in order, as 1.35's
      // executeWithResults does, and the batch ends as a success does.
      const [first] =
        (def.retry?.attempts as number) > run.attempt_ ? errors.values() : [];
      if (first) {
        // Quirk i: the rest leave flight; the failed ones are the batch now,
        // and a sibling's write that satisfied its own requirement does not
        // end their retries.
        run.reqs_ = [...errors.keys()];
        run.satisfied_ &&= !done[0];
        host.leave_(run, done);
      } else {
        run.done_ = true;
      }
      for (const req of first ? done : run.reqs_!) {
        host.tell_(run, req, errors.get(req));
      }
      if (first) {
        throw first;
      }
    } finally {
      await 0;
      await 0;
    }
  }

  /** End a queue's window and put an empty one in its place; returns it. */
  const take = (id: string) => {
    const queue = queues.get(id);
    clock.clearTimeout(queue?.timer_ as number);
    queues.set(id, { reqs_: new Map(), timer_: 0 });

    return queue!;
  };

  function flush(id: string) {
    if (!queues.get(id)!.reqs_.size) {
      return;
    }
    const queued = [...take(id).reqs_.values()];
    const reqs = queued.map(([req]) => req);
    const def = defs[id]!;
    if (!def.resolveBatch && !def.resolveBatchWithResults) {
      // (at): each one an ordinary single run, as 1.35 runs it unbound.
      for (const req of reqs) {
        host.start_(def, id, req);
      }

      return;
    }
    // W5: each key's last baseline; a mixed batch's span its passes (k).
    const baseline = queued.reduce<Baseline>(
      (all, [, base]) => (base && new Map([...(all ?? []), ...base])) || all,
      undefined,
    );
    const run = host.run_(id, reqs[0]!, reqs);
    // 1.35's executeBatch, then its onResolutionComplete after every batch,
    // however it ends, as a single run's: one ended by a rethrow (boundary
    // "throw") still lets settle() go, and escapes as 1.35's one unhandled
    // rejection.
    const end = () => {
      ending--;
      context.settled();
    };
    (async () => {
      try {
        await (run.p_ = host.execute_(def, run, baseline, call));
      } finally {
        host.leave_(run);
        ending++;
      }
      // 1.35 asks for the pass only when the batch resolves (executeBatch's
      // `.then`), one tick after it ends; a rethrow (boundary "throw") asks
      // for none.
      context.schedule();
    })().then(end, (error) => {
      end();
      throw error;
    });
  }

  const batcher: Batcher = {
    add_(id, def, req, baseline) {
      if (!queues.has(id)) {
        take(id);
      }
      // A requirement is in a call at most once: one added again while it
      // waits (the "retry" boundary's pass and quirk a's requeue, or a bound
      // one retracted and raised) moves to the end, with its new baseline.
      queues.get(id)!.reqs_.delete(req.id);
      // 1.35's defaults, read at each add.
      const { windowMs, maxSize } = { windowMs: 50, ...def.batch };
      if (queues.get(id)!.reqs_.size >= (maxSize || 10_000)) {
        flush(id);
      }
      // A flush leaves a fresh queue in its place.
      const queue = queues.get(id)!;
      queue.reqs_.set(req.id, [req, baseline]);
      if (maxSize && queue.reqs_.size >= maxSize) {
        flush(id);
      } else {
        // (ap): from the first add to an empty queue, not moved by later ones.
        queue.timer_ ||= clock.setTimeout(() => flush(id), windowMs, {
          owner: kernel.owner,
          kind: "batch",
        });
      }
    },
    drop_(ids, only, resolver) {
      for (const [id, { reqs_: reqs }] of queues) {
        for (const [key, [req]] of reqs) {
          if ((!only || key === only) && (!resolver || id === resolver)) {
            reqs.delete(key);
            ids.push(key);
            host.canceled_(id, req);
          }
        }
        // An empty queue keeps no timer: the next add opens a window.
        if (!reqs.size) {
          take(id);
        }
      }
    },
    queued_: (busy) =>
      (busy && ending > 0) ||
      [...queues.values()].some((queue) => queue.reqs_.size > 0),
  };
  return (given) => {
    host = given;

    return batcher;
  };
};

/** A resolver's `batch:` value from batch(): its config and the batching part. */
export interface BatchFeature extends Feature<"batch">, BatchConfig {
  /**
   * Type only, no runtime key: a plain `{ enabled: true, … }` lacks it, so
   * the type error at a resolver's `batch:` names the import (as
   * `Missing<K>` names it for a system member).
   */
  readonly 'Directive: wrap in batch() from "@directive-run/core/batch"': true;
}

/**
 * The `batch` feature (F12): a resolver's `batch: batch({ windowMs: 10,
 * maxSize: 25 })` batches its requirements as 1.35's `batch: { enabled:
 * true, … }` does. `enabled` defaults to true (`enabled: false` stays off)
 * and `windowMs` to 50, 1.35's default. batch(batch(x)) is batch(x).
 */
export const batch = (config: Partial<BatchConfig> = {}): BatchFeature =>
  ({
    enabled: true,
    windowMs: 50,
    ...config,
    [FEATURE]: "batch",
    install: withBatch,
  }) as BatchFeature;
