/**
 * A differential scenario: the same definitions and the same steps, run on
 * every engine, must produce the same trace.
 *
 * `scenario(name, build, steps)` registers a test. It runs the reference
 * engine twice and each engine under test once:
 *
 * - reference vs reference proves the scenario and the recorder are
 *   deterministic. Any difference here, incidental parts included, is never
 *   approvable: it means the trace holds something that is not behaviour
 *   (fix the recorder or the scenario) or the reference engine is itself
 *   nondeterministic (report it).
 * - reference vs engine under test is the comparison (diff/compare.ts,
 *   stream by stream). Each contract difference must be covered by an entry
 *   in `divergences.json`, which only Jason approves; incidental differences
 *   are printed as advisories.
 *
 * The engines under test are `local` always and `v2` once core-next exists,
 * for scenarios at or below `current` in layers.rules.json (each scenario's
 * layer is listed under `scenarios` there).
 *
 * Determinism is injected, not stripped: every run starts with fake timers
 * at time 0 (`Date`, `performance` and all timers), `Math.random` replaced
 * by a generator seeded per scenario, and console capture — all installed
 * before the engine loads, so load-time output is recorded too. Microtasks
 * stay real, so the engine's own scheduling is what is being compared.
 *
 * Internal: vitest-bound and patching process globals. The recorder
 * (record.ts) is the reusable part.
 */

import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { FUZZ_HISTORY_STEP_OPS } from "../lib/fuzz.js";
import {
  type Difference,
  compareContract,
  compareFull,
  comparePositions,
  diffJson,
  drawProblems,
  drawnResolvers,
  interleaving,
  isPastSharedPoint,
  isPastStop,
  latestPosition,
  straddlesStop,
  traceIdProblems,
} from "./compare.js";
import "./coverage.js";
import { type CoreApi, type EngineHandle, engines } from "./engines.js";
import { type Features, featureOptions } from "./features.js";
import {
  type Bound,
  type Excuse,
  LIKE,
  PLUGIN_COUNTERS,
  admits,
  canceledIdOf,
  excuseFor,
  names,
} from "./fingerprint.js";
import { isLogLine, logProjectionProblems } from "./log-projection.js";
import { type Json, normalize } from "./normalize.js";
import {
  type Recorder,
  type TraceEntry,
  createRecorder,
  record,
} from "./record.js";

const here = dirname(fileURLToPath(import.meta.url));

export type AnySystem = any;

export interface BuildContext {
  core: CoreApi;
  /** The same engine instance's `/plugins` entry (persistence, logging, …). */
  plugins: Record<string, any>;
  /**
   * The same instance's other entries by subpath (`./testing`,
   * `./adapter-utils`, `./worker`, `./migration`, `./internals`).
   */
  entries: Record<string, Record<string, any>>;
  /**
   * The same instance's 2.0 feature factories (empty on v1 and local). The
   * runner passes them to `createSystem` and a `create` hook's options
   * itself (diff/features.ts featureOptions); a step that makes another
   * system passes `featureOptions(options, ctx.features)` too.
   */
  features: Features;
  /** Per-run storage shared by build() and run steps (e.g. a source's publish). */
  handles: Record<string, any>;
  /** Report an outside-world effect into the trace (`external`). */
  external(data: unknown): void;
}

/** createSystem options without the recorder (it is appended). */
export type Build = (ctx: BuildContext) => Record<string, unknown>;

export type Step =
  | { op: "dispatch"; event: Record<string, unknown> }
  | { op: "set"; key: string; value: unknown }
  | { op: "batch"; writes: [string, unknown][] }
  | { op: "advance"; ms: number }
  | { op: "tick" }
  | { op: "settle" }
  | { op: "checkpoint"; label: string }
  | { op: "start" }
  | { op: "stop" }
  | { op: "destroy" }
  | { op: "back"; steps?: number }
  | { op: "forward"; steps?: number }
  | { op: "snapshot"; label: string }
  | { op: "restore"; label: string }
  | {
      op: "run";
      label: string;
      fn: (system: AnySystem, ctx: BuildContext) => unknown;
    }
  | {
      /**
       * A second system (the fuzz model's `twin` step): `open` creates and
       * starts it, its `settle()` goes through the shared wait as a
       * `settle` step's does (`SettleDrain`, keyed by this step's index),
       * and `close` then reads and destroys it. In the trace it is a `run`
       * step of its label. If its `settle()` throws, `close` does not run.
       */
      op: "twin";
      label: string;
      open: (system: AnySystem, ctx: BuildContext) => AnySystem;
      close: (twin: AnySystem, ctx: BuildContext) => unknown;
    };

export interface ScenarioDef {
  name: string;
  build: Build;
  steps: Step[];
  /** Seed for Math.random (default: derived from the name). */
  seed?: number;
  /** The scenario's layer (L0–L13): v2 runs it only at or below `current`. */
  layer?: string;
  /**
   * Whether the recorder subscribes to derivations (default true). Off for
   * scenarios about what a reader sees of a derivation nobody observes.
   */
  observeDerivations?: boolean;
  /** Timer callbacks one run may make (default RUN_BUDGET). */
  budget?: number;
  /**
   * A fuzz case's triggers (diff/fuzz/model.ts `specTriggers`): a divergence
   * with `when` covers a difference only in a case that has all of them.
   */
  triggers?: readonly string[];
  /**
   * Make the system from the built config instead of `core.createSystem`
   * (the fuzz's `testSystem` view builds it through `createTestSystem`).
   * The recorder's plugin is already in `config.plugins`.
   */
  create?: (config: Record<string, unknown>, ctx: BuildContext) => AnySystem;
  /**
   * What to record about the system at every checkpoint, beside its facts,
   * derivations and inspect() (`Recorder.view`).
   */
  view?: (system: AnySystem, ctx: BuildContext) => unknown;
  /**
   * Fuzz cases only (diff/fuzz/model.ts): the shared wait at a `settle`
   * step. Hand scenarios never set it, so their signed (as) entries keep
   * pinning 1.35's early `settle()`.
   */
  settleDrain?: SettleDrain;
}

/**
 * The fuzz harness's shared wait at a `settle` step (Jason, 2026-11-07:
 * "One shared wait (Recommended)", which replaced the separate drains of
 * 1.35's batches, Jason, 2026-11-06: "Wait out 1.35's batches
 * (Recommended)", and of 2.0's detached batch runs, Jason, 2026-11-07:
 * "Wait out 2.0's detached batches too (Recommended)"). 1.35's `settle()`
 * resolves while a batch still runs; 2.0's waits for it (row (as)), but not
 * for a detached run (a bound run whose requirement was retracted leaves
 * flight unaborted, RFC-0003). So after `settle()` resolves, both engines'
 * fake clocks advance together to one common time: the first at which
 * neither has a batch still running (`busy`; on 1.35 any batch, on 2.0 a
 * detached run, since its attached ones are what its `settle()` waited
 * for). The `settle` checkpoint is recorded there, on both engines at the
 * same fake time.
 *
 * The engines run one after the other, so the common time is found in
 * rounds (`runScenario`): each run waits until its own batches end and
 * reports when (`SettleWait`); at the first `settle` step where the
 * reference and v2 ended at different times, the later time becomes that
 * step's target (`targets`), both run again advancing to it, and so on
 * until every step ends at the same time on both. Each run's own wait is
 * capped at `boundMs` of fake time after its `settle()` resolved:
 *
 * - both still running at the cap: the case never settles and is
 *   discarded (`ScenarioResult.neverSettles`, on its own count; Jason,
 *   2026-11-07: "Discard, own count (Recommended)");
 * - only 1.35 still running while 2.0 finished: discarded the same way;
 * - only 2.0 still running while 1.35 finished in the same time: the case
 *   fails, as a 2.0 bug, naming what kept 2.0 live, unless an approved
 *   `ends` entry had already stopped the case's comparison on 2.0 strictly
 *   before 2.0 outworked the reference: the stop's record comes before the
 *   point 2.0's clock reached the time the reference's batches finished at
 *   that step (`SettleWait.quietAt`, cut on 2.0's trace as
 *   `SettleWait.cutAt`), by the same `stopsBefore` test the timer-budget
 *   runaway uses. Then the case is discarded after the stop, like that
 *   runaway: counted toward the runaway limit, max(1%, 2), naming the
 *   stopping entry (Jason, 2026-11-08: "Use 'Discard after the stop' (Recommended)", which replaced the write-after-cancel
 *   rule of the same day). A stop after the reference finished, or none,
 *   still fails. `writeAfterAbort` is only an annotation in the report.
 *
 * A v2 whose `settle()` resolved with attached work left (`attached`, read
 * at the instant it resolved; its settle() resolved early) takes no part: its clock does not advance and
 * it checkpoints at once, so it still differs. Hand scenarios never set
 * the rule, so their signed (as) entries keep pinning 1.35's early
 * `settle()`. Self-tests: diff/self/settle-drain.test.ts.
 */
export interface SettleDrain {
  /** Why a batch is still live (shown if the wait passes its cap), or false. */
  busy(ctx: BuildContext, system: AnySystem): string | false;
  /**
   * v2 only: why its `settle()` resolved with attached work left (the
   * system is not settled, or a run is in flight), or false. When it says
   * why, v2 does not join the wait at that step.
   */
  attached?(ctx: BuildContext, system: AnySystem): string | false;
  boundMs: number;
  /**
   * How many writes the run's handlers have made so far while their signal
   * was aborted (diff/fuzz/model.ts `BatchLedger.writeAfterAbort`). Read at
   * each wait's start and end (`SettleWait.writeAfterAbort`), and only
   * reported: it decides no verdict.
   */
  writeAfterAbort?(ctx: BuildContext): number;
}

/**
 * The engines with 1.35's `settle()`, which does not wait for a batch: the
 * reference and the workspace engine (packages/core, the 1.x line).
 */
export const DRAIN_ENGINES: ReadonlySet<string> = new Set(["v1", "local"]);

/**
 * Whether `engine` is on 1.35's line: those in DRAIN_ENGINES, and a faulted
 * copy of the workspace engine (`local+<fault>`, diff/self/faults.ts),
 * which is the 1.x line too. Never v2.
 */
export function drains(engine: { name: string }): boolean {
  return DRAIN_ENGINES.has(engine.name) || engine.name.startsWith("local+");
}

/**
 * Whether `engine` is v2 (or a wrapped v2, `v2+<…>`): its wait is checked
 * for attached work first (`SettleDrain.attached`), and its times set the
 * shared targets with the reference's.
 */
export function drainsDetached(engine: { name: string }): boolean {
  return engine.name === "v2" || engine.name.startsWith("v2+");
}

/** One `settle` step's wait on one run (the shared wait). */
export interface SettleWait {
  /** The step's index. */
  step: number;
  /** Fake time when `settle()` resolved. */
  resolvedAt: number;
  /** Fake time the wait ended: the `settle` checkpoint's time. */
  endAt: number;
  /** v2 only: why it took no part (attached work left at `settle()`). */
  attached?: string;
  /** Why a batch was still live at the cap, if one was. */
  live?: string;
  /** Whether the clock advanced. */
  waited: boolean;
  /** Writes the handlers made while their signal was aborted, during this wait. */
  writeAfterAbort?: number;
  /**
   * Fake time from which no batch was live through the wait's end: when
   * this run's batches finished at this step, whatever target it then ran
   * on to (the wait's end when live at the cap).
   */
  quietAt?: number;
  /**
   * v2 only: the trace's length just before its clock first reached the
   * reference's `quietAt` at this step (the cut for `stopsBefore`): every
   * record at a lower index was emitted while 2.0 had run no longer than
   * the reference needed to finish its batches.
   */
  cutAt?: number;
}

/** One run's part in the shared wait: the rule, the targets, and what it did. */
interface DrainRun {
  rule: SettleDrain;
  /** Each `settle` step's common end time, where one is known. */
  targets: ReadonlyMap<number, number>;
  /** Steps whose target is the other engine's time live at its cap. */
  judge: ReadonlySet<number>;
  waits: SettleWait[];
  /** v2: its wait is checked for attached work first. */
  v2: boolean;
  /** The trace's current length. */
  mark: () => number;
  /** v2: each `settle` step's reference `quietAt`, where `cutAt` is taken. */
  cuts: ReadonlyMap<number, number>;
  /** A wait that stalled (a call live and no timer left). */
  problem?: string;
  /**
   * Whether the run has passed its timer budget (`installBudget`): the
   * harness has then cleared every timer and drops every callback itself,
   * so a call left live with no timer is its doing, not the engine's, and
   * the run is judged as a runaway instead (`runScenario`).
   */
  pastBudget: () => boolean;
}

/**
 * The shared wait on one run at `settle` step `step`: advance the fake
 * clock to the step's target, if one is set, then while a batch is live
 * (`busy`), up to the cap, `boundMs` of fake time after `settle()`
 * resolved. At a `judge` step the target is the other engine's time at its
 * cap: still busy on reaching it, this run is live at the cap too.
 */
async function waitOutBatches(
  drain: DrainRun,
  system: AnySystem,
  ctx: BuildContext,
  step: number,
  attachedAtSettle: string | false | undefined,
): Promise<void> {
  // Let 2.0's end-of-batch microtask chain (handler return, the call's
  // finally, the next `schedule()`) run before `busy` is read, or the wait
  // breaks early and the follow-up pass lands in the next step.
  await flushMicrotasks();
  const from = Date.now();
  const wait: SettleWait = {
    step,
    resolvedAt: from,
    endAt: from,
    waited: false,
  };
  drain.waits.push(wait);
  // Read at the instant settle() resolved (`apply`), not here: driving
  // settle() to its end can let a timer due in that same millisecond run
  // after it resolved, and work that timer starts was not left attached by
  // settle(); 1.35 waits such work out like any other (deep seed 24301).
  const attached = drain.v2 ? (attachedAtSettle ?? false) : false;
  if (attached !== false) {
    // v2's settle() resolved early, with attached work left: it takes no
    // part in the wait, and its checkpoint must differ.
    wait.attached = attached;

    return;
  }
  // One timer at a time, as the engine's own wait goes, so a run whose own
  // end is the target stops at the very same point; before the target it
  // goes on even when nothing is live. A sentinel timer at the target keeps
  // the clock moving there and is cleared after.
  const target = Math.max(drain.targets.get(step) ?? from, from);
  const judge = drain.judge.has(step);
  const sentinel =
    target > from ? setTimeout(() => {}, target - from) : undefined;
  const wroteBefore = drain.rule.writeAfterAbort?.(ctx) ?? 0;
  const cut = drain.v2 ? drain.cuts.get(step) : undefined;
  if (cut !== undefined && from >= cut) {
    wait.cutAt = drain.mark();
  }
  let quietAt: number | undefined;
  for (;;) {
    const why = drain.rule.busy(ctx, system);
    if (why === false) {
      quietAt ??= Date.now();
    } else {
      quietAt = undefined;
    }
    if (why === false && Date.now() >= target) {
      break;
    }
    if (
      why !== false &&
      (Date.now() - from > drain.rule.boundMs ||
        (judge && Date.now() >= target))
    ) {
      wait.live = `${why}, ${Date.now() - from} ms after settle() resolved (cap ${drain.rule.boundMs} ms${Date.now() - from > drain.rule.boundMs ? "" : `; judged at ${target} ms, where the other engine was live at its cap`})`;
      break;
    }
    if (vi.getTimerCount() === 0) {
      // Nothing left can move the system: done, unless a call still runs.
      if (why !== false && why.startsWith("a call ") && !drain.pastBudget()) {
        drain.problem ??= `the shared wait at step ${step} stalled: ${why}, and no timer left`;
      }
      break;
    }
    wait.waited = true;
    const before = drain.mark();
    await vi.advanceTimersToNextTimerAsync();
    await flushMicrotasks();
    if (cut !== undefined && wait.cutAt === undefined && Date.now() >= cut) {
      // Records the timers at or past the cut made are not before it.
      wait.cutAt = before;
    }
  }
  clearTimeout(sentinel);
  wait.endAt = Date.now();
  wait.quietAt = quietAt ?? wait.endAt;
  if (cut !== undefined) {
    wait.cutAt ??= drain.mark();
  }
  wait.writeAfterAbort = (drain.rule.writeAfterAbort?.(ctx) ?? 0) - wroteBefore;
}

/** Rounds of the shared wait before it is called unsettled. */
export const SHARED_WAIT_ROUNDS = 12;

/**
 * The next targets for the shared wait, from the reference's and v2's
 * waits under `targets`, or undefined once they agree: every `settle` step,
 * up to the first with a batch still live at the cap, ended at the same
 * fake time on both (v2 counts only where it took part). At the first step
 * where they did not, the later end time becomes its target, and the
 * targets of later steps are dropped (they depend on it). An engine live at
 * the cap sets the target too: the other's clock must run as long, so
 * "finished in the same time" is judged with both clocks advanced alike.
 */
export function nextTargets(
  reference: readonly SettleWait[],
  v2: readonly SettleWait[] | undefined,
  targets: ReadonlyMap<number, number>,
  judgeOf: ReadonlySet<number> = new Set(),
): { targets: Map<number, number>; judge: Set<number> } | undefined {
  for (const r of reference) {
    const found = v2?.find((w) => w.step === r.step);
    const c = found?.attached === undefined ? found : undefined;
    const rLive = r.live !== undefined;
    const cLive = c?.live !== undefined;
    let end: number | undefined;
    let judged = false;
    if (rLive && cLive) {
      return undefined;
    }
    if (rLive || cLive) {
      // One live at its cap: the other must have run as long, then the
      // case is judged (it cannot be advanced past the cap).
      const live = rLive ? r : (c as SettleWait);
      const other = rLive ? c : r;
      if (other === undefined || other.endAt >= live.endAt) {
        return undefined;
      }
      end = live.endAt;
      judged = true;
    } else if (c !== undefined && c.endAt !== r.endAt) {
      end = Math.max(r.endAt, c.endAt);
    }
    if (end !== undefined) {
      const next = new Map<number, number>();
      for (const [step, at] of targets) {
        if (step < r.step) {
          next.set(step, at);
        }
      }
      next.set(r.step, end);
      const judge = new Set<number>();
      for (const step of judgeOf) {
        if (step < r.step) {
          judge.add(step);
        }
      }
      if (judged) {
        judge.add(r.step);
      }

      return { targets: next, judge };
    }
  }

  return undefined;
}

/** The first `settle` step a batch was still live at the cap, if any. */
export function firstLive(
  waits: readonly SettleWait[],
): SettleWait | undefined {
  return waits.find((w) => w.live !== undefined);
}

/**
 * An approved difference. It covers a difference in `scenario` on `stream`
 * with this `kind`; `engine`, `step`, `op` and `path` (a prefix inside the
 * entry) narrow it when given. Keyed by content, never by trace index.
 *
 * `ends: true` (fuzz only, signed; the census rejects it anywhere else)
 * marks an approved quirk whose consequences cascade: the difference it
 * covers ends the comparison of that fuzz case (`explain`).
 *
 * `when` (fuzz only) narrows an entry to the fuzz cases that have every
 * trigger it lists (`covers`; lib/fuzz.ts `FUZZ_TRIGGERS`). `during` (fuzz
 * only) narrows it to a difference in a step of that op (`stepOps`): row
 * (as)'s abort happens only while a settle step's settle() waits, so its
 * entry has `during` "settle" and never covers an abort in another step. For
 * a `moved` difference the step is the engine's own record's (`engineStep`),
 * not the reference's.
 * `group` (fuzz
 * only) is read by the census alone: an entry of a group is stale only when
 * no entry of its group covered a difference in the run.
 *
 * What it excuses is named, not just its class (P3-F1). A hand scenario's
 * entry lists its records in `excuses`, each with a `count` (`Excuse`); a
 * fuzz entry, whose records differ from seed to seed, gives a `bound` on
 * their payloads instead (`Bound`). `covers` reads both; `explain` also
 * stops an excuse at its count. Absent, the entry is the old wildcard over
 * its class: the census requires one of them on every entry.
 */
export interface Divergence {
  id: string;
  scenario: string;
  stream: string;
  kind: string;
  engine?: string;
  step?: number;
  op?: Difference["op"];
  path?: string;
  ends?: boolean;
  when?: string[];
  /** Fuzz only: the op of the step the difference must be in (`stepOps`). */
  during?: string;
  group?: string;
  excuses?: Excuse[];
  bound?: Bound;
  /**
   * Fuzz only: the entry covers a difference only when the same engine's
   * differences in the same case include one at or before it (its latest
   * position, `[step, phase, matched]`) that `requires` describes: its
   * stream, kind and op, and its `bound` if given (`covers`, given the
   * case's differences). Row n's batch entries require 2.0's own timeout
   * record of a batch call, so a batch record a case merely configured with
   * a timeout lacks is not excused (L7 follow-ups; deep case 1/1967 hid the
   * re-raise bug that way).
   */
  requires?: Requirement;
  /**
   * Fuzz only: the op of a step the difference must come after (`stepOps`):
   * the 2/352 entries cover a late write's hooks only after `destroy`. A
   * list names any one of several ops: the second-cancel entries take any
   * history move (`goTo`, `back` or `forward`; the owner's "Any history move
   * (Recommended)", 2026-11-26).
   */
  afterOp?: string | readonly string[];
  /**
   * Fuzz only, op `missing`: the entry covers only a dropped repeat
   * (`Difference.repeat`), a record the reference made more times in its
   * step than the engine did, never one the engine lacks outright: row
   * (av)'s second cancel at a stop of a requirement 1.35's queue held
   * twice (PR seed 15).
   */
  repeats?: true;
  /**
   * Op `moved` only: which way the engine's record moved, one step later
   * (1, the default), one step earlier (-1) than the reference's, or
   * earlier in the same step (0) (`fileMoves`, `Difference.by`).
   */
  by?: 1 | -1 | 0;
  /**
   * Fuzz only, op `moved`, a compute record (onDerivationCompute,
   * derivation.compute), with no `by` (the L13 gate's run 3, row (bx)'s
   * knock-on): the entry covers only a compute the engine made one or more
   * steps earlier than 1.35 and before 1.35's next read of that derivation
   * (`Difference.beforeRead`, `fileMoves`): the two records are equal as
   * compared (`sameAsCompared`: the same derivation, value and
   * dependencies), 1.35 computes that derivation nowhere between the two
   * (its record is its next compute, the read that found it stale), and no
   * other record of that derivation differs between them. `fileMoves`
   * tries the `by` entries first, so a move they cover stays theirs.
   */
  beforeRead?: true;
  /**
   * Fuzz only, op `changed`, hook onFactsBatch (or onHistoryNavigate at
   * `args[1]`, seed 282449414), `during` "back" (the L13 gate's run 3, row
   * (be)): the entry covers only a restore's batch (or the navigate call's
   * landing index) in a `back` that crosses a closed changeset (`Difference.acrossChangeset`,
   * `markAcrossChangeset`): from at or past the changeset's end, 1.35
   * lands inside it and the engine on its start, and the facts the
   * engine's restore leaves equal the facts it held when the changeset
   * began.
   */
  acrossChangeset?: true;
  /**
   * Fuzz only, op `changed`, hook onFactsBatch (or onHistoryNavigate at
   * `args[1]`, seed 282449414's case 2056), `during` "back" (the L13
   * gate's run 4, row (be)'s second form): the entry covers only a
   * restore's batch (or the navigate call's landing index) in a `back` of
   * two or more steps that starts on a
   * closed changeset's own end (`Difference.fromChangesetEnd`,
   * `markAcrossChangeset`): 1.35 lands on the changeset's start and the
   * engine the rest of the steps before it, and the facts the engine's
   * restore leaves equal the snapshot it took at the index it lands on.
   */
  fromChangesetEnd?: true;
  /**
   * Fuzz only, op `missing`, with `when` "resolverRetry" (the L13 gate's
   * run 4, row a's knock-on): the entry covers only a completion record
   * of a resolver's run that the engine cancelled in the pass right after
   * the write of a re-dispatched run, one only the engine started after
   * the resolver failed (`Difference.afterRetryWrite`,
   * `markAfterRetryWrite`).
   */
  afterRetryWrite?: true;
  /**
   * Fuzz only, with `when` "navigatedPaused" (row (ay)'s thrown form;
   * nightly seed 282449414, the owner's "Extend (ay), sign it
   * (Recommended)", 2026-12-05): the entry covers a difference only in a
   * step after a navigation step that threw on both engines while a
   * `pause` step's pause was set, with no `resume`, `destroy`, `twin` or
   * `restore` step between them (`Difference.afterPausedThrow`,
   * `markAfterPausedThrow`). A navigation that did not throw, or threw on
   * one engine only, marks nothing.
   */
  afterPausedThrow?: true;
  /**
   * Fuzz only, hook onDerivationInvalidate, op `changed` (path `args[0]`)
   * or `extra`, with `when` "watchIncludesFacts" (the L13 gate's finish,
   * row (bx)'s knock-on; deep seed 1): the entry covers only the two
   * differences of a run of invalidations the engine opens with a
   * derivation that is stale on 1.35 (`Difference.staleLed`,
   * `markStaleLed`): the pair of 1.35's live derivation with the engine's
   * stale-on-1.35 one, and the engine's own invalidation of 1.35's
   * derivation later in the same run.
   */
  staleLed?: true;
  /**
   * Fuzz only, op `changed`, path `args[0].$error.sourceId`, hook onError
   * or onErrorRecovery, with `when` "watchIncludesFacts" (the L13 gate's
   * finish, row (bx)'s knock-on; deep seed 24301): the ids of row (bx)'s
   * entries for the repaired pairing and for the extra read's warning. The
   * entry covers a pair of two recoverable derivation errors with the same
   * message, from one derivation to another, only where the same step
   * holds the opposite pair of that kind (the engine's derivation on 1.35
   * and 1.35's on the engine, the same message) that one of the listed
   * `changed` entries covers, and an extra console warning that one of the
   * listed `extra` entries covers (`swapped`). So the two pairs are one
   * swap of records both engines made, around the extra read.
   */
  swapOf?: string[];
  /**
   * Op `moved` only (L12 gate run 4): a path both records must hold equal,
   * such as a compute's id (`args[0]`, `event.id`), so a move between two
   * different records is never excused.
   */
  same?: string;
  /**
   * Fuzz only (L12 gate run 4): the entry covers a derivation's record only
   * while, on the reference, that derivation's last compute threw or it
   * has never computed (`Difference.stale`, `markStale`).
   */
  stale?: true;
  /**
   * Fuzz only, op `missing` (L12 gate run 5): the entry covers a
   * requirement's cancel record only after both engines reported that
   * requirement met and neither has created or canceled it since
   * (`Difference.afterMet`, `markAfterMet`): row t's third path for a batch
   * run, a cancel 1.35 adds after the completion (PR seed 17).
   */
  afterMet?: true;
  /**
   * Fuzz only, op `missing` (L12 gate run 5): the entry covers a
   * requirement's cancel record only after both engines reported that
   * requirement's run failed (its onResolverError, from the same resolver)
   * and neither has created, started, completed, met or canceled it since
   * (`Difference.afterError`, `markAfterError`): row t's error shape for a
   * batch run, a cancel 1.35 adds after the error (PR seed 17's second
   * shrink).
   */
  afterError?: true;
  /**
   * Fuzz only, op `missing` or `changed` (L12 gate run 5): the entry
   * covers a requirement's cancel record only after both engines reported
   * that requirement's run's outcome (complete and the requirement met, or
   * its error) and then one cancel of it, in that order and from the same
   * resolver, with no other lifecycle hook of it since but 1.35's own
   * further cancels (`Difference.afterCancel`, `markAfterCancel`): the
   * further cancels 1.35 reports for a batch run that finished or failed
   * (PR seed 17's fourth and fifth shrinks). On an op `changed` entry (the
   * mispaired form, PR seed 17's seventh case): the pair's 1.35 record is
   * such a further cancel, and the engine's record is a cancel of another
   * requirement that 1.35 also cancels in the same step and phase, as many
   * times as the engine does, and equals 1.35's own unpaired record of it
   * as compared (`mispairedForm`).
   */
  afterCancel?: true;
  /**
   * Fuzz only, op `changed` or `missing` (L12 gate run 5, row t's shared
   * mispairing rule; the owner's 2026-11-26 answer): the entry covers only
   * a cancel record in the mispaired form (`Difference.mispaired`,
   * `markMispaired`). On op `changed`: a pair of two cancel records where
   * the engine's record cancels a different requirement, one that 1.35
   * also cancels in the same step and phase, as many times as the engine
   * does, and equals 1.35's own unpaired record of that requirement as
   * compared (`mispairedForm`): the same resolver, constraint and
   * requirement body, not only the same id. On op `missing`: 1.35's own
   * cancel of that other requirement, which such a pair left unpaired and
   * whose engine record equals it.
   */
  mispaired?: true;
  /**
   * Fuzz only, op `changed` with `mispaired`: the ids of approved row t
   * entries of op `missing`, each an exception for a cancel record 1.35
   * makes and the engine does not. The entry covers a mispaired pair only
   * where one of them covers 1.35's record of the pair as the unpaired
   * missing difference it would otherwise be (`unpairedHalf`), by that
   * entry's own conditions: its triggers, step condition, bound and marker
   * (`afterMet`, `afterError`, `afterCancel`). So the listed entry decides
   * 1.35's side and `mispaired` decides the engine's.
   */
  extraCancelOf?: string[];
  /**
   * Fuzz only, op `missing` with `mispaired`: the ids of the `changed`
   * entries of the shared mispairing rule. The entry covers 1.35's unpaired
   * cancel of the other requirement only where the case holds the pair
   * that took the engine's cancel of it (a `changed` difference marked
   * `mispaired`, of the same kind, step and phase, whose engine record
   * equals this record as compared, `sameAsCompared`) and one of the named
   * entries covers
   * that pair. So the cancel left unpaired is excused only where the pair
   * is: where no row t entry approves 1.35's extra cancel, both fail.
   */
  mispairedBy?: string[];
  /**
   * Fuzz only, op `missing` or `changed` (the L13 gate's run 2, row (cg);
   * the owner's "Approve 2.0's: report once (Recommended)", 2026-11-28):
   * the entry covers only an error report 1.35 made twice for one failure
   * (`Difference.reportedTwice`, `markReportedTwice`). On op `missing`:
   * the report 1.35 made again, in a step and phase where it made that
   * record exactly twice as often as the engine. On op `changed`: a pair
   * whose 1.35 record is such a second report and whose engine record
   * equals 1.35's own unpaired record as compared (`reportedTwiceForm`).
   */
  reportedTwice?: true;
  /**
   * Fuzz only, op `changed` with `reportedTwice`: the ids of row (cg)'s
   * entries of op `missing`. The entry covers a pair only where one of
   * them covers 1.35's record of the pair as the unpaired missing
   * difference it would otherwise be (`unpairedHalf`), by that entry's own
   * conditions (its triggers and bound). So the listed entry decides
   * 1.35's side and `reportedTwice` decides the engine's.
   */
  secondReportOf?: string[];
  /**
   * Fuzz only, op `changed`, stream `external` (L12 gate run 5, the shared
   * plugin-counter rule; the owner's "Counters follow approved records
   * (Recommended)", 2026-11-26): the entry covers a plugin counter's
   * difference only where the records that other approved entries already
   * explain in the same case account for it exactly (`counterExplained`,
   * `PLUGIN_COUNTERS`): the counter's 1.35 value less its 2.0 value equals
   * the number of explained records of the hook kind it counts, for the key
   * it is keyed by, that 1.35 has and 2.0 lacks, less those 2.0 has and 1.35
   * lacks. `explain` reads it in a second pass, after every other entry.
   */
  counterFollows?: true;
  /**
   * Fuzz only, op `changed`, stream `external`, kind `history` (L12 gate
   * run 5, row (ay)'s knock-on in the history record; the owner's "Approve
   * (ay) knock-on, keep going (Recommended)", 2026-11-27): the entry covers
   * a history record's `ids`, `index` and `length` only where the
   * snapshots row (ay)'s own entries already explain as missing on the
   * engine, after a paused goTo in the same case, account for all three
   * exactly (`historyFollows`). The explained records are those of the
   * entries of this entry's `group`. `explain` reads it in a second pass,
   * after every other entry.
   */
  snapshotFollows?: true;
  reason: string;
  approvedBy: string;
  date: string;
}

/** What an entry's `requires` asks of the case's other differences. */
export interface Requirement {
  stream: string;
  kind: string;
  op: Difference["op"];
  bound?: Bound;
  /**
   * "any": anywhere in the case, not only at or before (the other half of
   * a pair the comparison could not pair, such as 1.35's later call that
   * (ap) moves).
   */
  order?: "any";
  /**
   * A path (`data[1].version`, `args[0]`) the other difference's record
   * must hold equal to the covered one's (L12 gate run 4): a watch callback
   * 2.0 lacks is excused only by its own earlier delivery of the same
   * snapshot version. For a covered `changed` difference, a pairing of two
   * records, the record read is 1.35's whole one (L12 gate run 5,
   * `pairedHalf`): the entry covers the pairing only where the engine made
   * 1.35's record again, unpaired.
   */
  same?: string;
}

/** The scenario name every fuzz case runs under (diff/fuzz/model.ts `toScenario`). */
export const FUZZ_SCENARIO = "fuzz";

export type { Bound, Difference, Excuse };

export interface ScenarioResult {
  name: string;
  ok: boolean;
  /** Reference run twice differed: the scenario or recorder is not deterministic. */
  nondeterministic: Difference[];
  /** Contract differences against each engine under test. */
  differences: Difference[];
  /** Contract differences no divergence covers. */
  unexplained: Difference[];
  /** Incidental differences and interleaving changes: printed, not failing. */
  advisories: string[];
  /** Divergence ids that covered at least one difference. */
  used: string[];
  /** Each covered difference, with the entry and excuse that covered it. */
  covered?: Covered[];
  /** Where an `ends` divergence stopped the comparison of a fuzz case. */
  ended: Ended[];
  /** Engines compared against the reference. */
  compared: string[];
  traces: { reference: TraceEntry[]; candidate: TraceEntry[] };
  /**
   * Each engine under test's trace, by name (`traces.candidate` is the
   * first engine's, the workspace 1.x engine's by default): a reported
   * fuzz case's file takes v2's from here (lib/fuzz.ts `caseFile`).
   */
  engineTraces?: Record<string, TraceEntry[]>;
  /**
   * The reference's first run passed the timer-callback budget: the case
   * itself never settles, so nothing is compared (`ok` is false; the fuzzer
   * discards such a case as a runaway and counts it).
   */
  runaway: boolean;
  /**
   * `settle` steps at which the reference's first run's clock advanced in
   * the shared wait (`SettleDrain`; Jason, 2026-11-07: "One shared wait
   * (Recommended)").
   */
  drained?: number;
  /** `settle` steps at which v2's clock advanced in the shared wait. */
  drainedDetached?: number;
  /**
   * Rounds the shared wait ran the reference and v2 to find each `settle`
   * step's common end time (1 when their own waits already agreed).
   */
  sharedRounds?: number;
  /**
   * The reference's first run still had a batch live at the shared wait's
   * cap (`SettleDrain.boundMs`) at a settle step: 1.35's batches never
   * settle (a "retry" boundary re-dispatching a batch whose errors 1.35
   * records after its run ends, a fallback batch nothing cancels, or two
   * writes chasing each other on both engines), so nothing is compared
   * (`ok` is false). The fuzzer discards such a case, like a reference
   * runaway, but counts it on its own, never toward the runaway limit, and
   * fails a seed with more than maxNeverSettles of them (lib/fuzz.ts;
   * Jason, 2026-11-07: "Discard, own count (Recommended)"). `bothLive`
   * says v2 was still live at the cap too, at or before that step.
   */
  neverSettles?: boolean;
  bothLive?: boolean;
  /**
   * Only v2 still had a batch live at the cap while 1.35's had finished in
   * the same time: the case fails, as a 2.0 bug (Jason, 2026-11-07: "One
   * shared wait (Recommended)"). Names what kept v2 live.
   */
  twoOnlyLive?: string;
  /**
   * Fuzz cases with the shared wait: each run's `settle` checkpoint times
   * (`SettleWait.endAt`), by engine (the reference's first run, and each
   * engine under test).
   */
  settleTimes?: Record<string, number[]>;
  /**
   * Runs that passed the budget where the reference's first run settled:
   * an engine under test that hangs, or a second reference run that did
   * (nondeterminism). Always a failure, except a run in `discarded`.
   */
  hung: string[];
  /**
   * Engines under test that passed the budget after an `ends` divergence
   * on that same engine had already stopped their comparison (the stop's
   * record came before the engine made more timer callbacks than the
   * reference's whole run, `stopsBefore`). Not a hang: the case is
   * discarded like a reference runaway and counted toward the same limit
   * (`tallyCase`). Its differences before the stop are still checked, so
   * the case can still fail on them (Jason, 2026-11-02: "Discard after the
   * stop"). v2 is discarded the same way when it alone was live at the
   * shared wait's cap after such a stop (Jason, 2026-11-08: "Use 'Discard after the stop' (Recommended)").
   */
  discarded: string[];
  /**
   * Each discard after a stop: the engine, the `ends` entry whose stop came
   * first, and whether it was at the shared wait's cap (`wait`) rather
   * than past the timer budget.
   */
  afterStop?: { engine: string; id: string; wait: boolean }[];
  /** Timer callbacks the reference's first run made. */
  fired: number;
  report: string;
}

/** A test-only hook: transform an engine before it runs (tamper tests). */
export type EngineWrap = (engine: EngineHandle) => EngineHandle;

export interface RunOptions {
  /** Replace the local engine under test (tamper tests inject faults here). */
  wrapCandidate?: EngineWrap;
  /** Use exactly these engines under test instead of the default set. */
  candidates?: EngineHandle[];
  /** Replace the reference engine (budget self-tests only). */
  wrapReference?: EngineWrap;
  divergences?: Divergence[];
}

// ---------------------------------------------------------------------------

export function readDivergences(): Divergence[] {
  return JSON.parse(
    readFileSync(join(here, "divergences.json"), "utf8"),
  ) as Divergence[];
}

interface LayerRules {
  current: string | null;
  scenarios?: Record<string, string>;
}

function readLayerRules(): LayerRules {
  return JSON.parse(
    readFileSync(join(here, "../layers.rules.json"), "utf8"),
  ) as LayerRules;
}

const layerNumber = (layer: string) => Number(layer.slice(1));

/** The highest layer core-next has built (layers.rules.json `current`); null until Phase 1. */
export function currentLayer(): string | null {
  return readLayerRules().current;
}

/** Whether v2 runs a scenario at `layer` under the current ladder. */
export function v2Runs(layer: string | undefined): boolean {
  const { current } = readLayerRules();

  return (
    current !== null &&
    layer !== undefined &&
    layerNumber(layer) <= layerNumber(current)
  );
}

function seedOf(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return h >>> 0;
}

/** mulberry32: small, fast and the same everywhere. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FAKED = [
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "setImmediate",
  "clearImmediate",
  "Date",
  "performance",
] as const;

/** Captured before any run installs fake timers. */
const realSetImmediate = globalThis.setImmediate;
const realSetTimeout = globalThis.setTimeout;
const realNow = Date.now.bind(Date);

/** Real wall-clock budget for work that settles off the fake clock. */
const REAL_ASYNC_BUDGET_MS = 2000;

const CONSOLE_LEVELS = ["log", "info", "warn", "error", "debug"] as const;

/**
 * The most timer callbacks (setTimeout, setInterval, setImmediate firings)
 * one engine run may make. Nothing else bounds a run: `advance` and the
 * fake clock run every timer that falls due, so a system whose timers keep
 * scheduling more (1.35 resolvers re-triggering each other through late
 * writes of cancelled bodies, legal 1.35 behaviour) never returns. Counted
 * on the fake clock, so the same case always lands on the same side.
 * `DIFF_RUN_BUDGET` overrides it (for measuring).
 */
export const RUN_BUDGET = Number(process.env.DIFF_RUN_BUDGET ?? 20_000);

type TimerFn = (cb: unknown, ...rest: unknown[]) => unknown;
const COUNTED = ["setTimeout", "setInterval", "setImmediate"] as const;

/**
 * Count timer callbacks on the (already installed) fake timers. Past
 * `limit` the run is a runaway: every pending timer is cleared and further
 * callbacks are dropped, so the run winds down; its trace is not compared.
 * `past` is the reference's own total: `pastAt` marks the trace's length
 * just before the callback that takes the count past it runs.
 */
function installBudget(limit: number, past: number, mark: () => number) {
  const g = globalThis as unknown as Record<string, TimerFn>;
  const fakes = COUNTED.map((name) => [name, g[name] as TimerFn] as const);
  const state: {
    fired: number;
    exceeded: boolean;
    at?: number;
    pastAt?: number;
  } = {
    fired: 0,
    exceeded: false,
  };
  for (const [name, fake] of fakes) {
    g[name] = function (this: unknown, cb: unknown, ...rest: unknown[]) {
      if (typeof cb !== "function") {
        return fake.call(this, cb, ...rest);
      }

      return fake.call(
        this,
        function (this: unknown, ...args: unknown[]) {
          if (state.exceeded) {
            return;
          }
          if (++state.fired === past + 1) {
            state.pastAt = mark();
          }
          if (state.fired > limit) {
            state.exceeded = true;
            state.at = mark();
            vi.clearAllTimers();

            return;
          }

          return (cb as (...a: unknown[]) => unknown).apply(this, args);
        },
        ...rest,
      );
    };
  }

  return {
    state,
    uninstall() {
      for (const [name, fake] of fakes) {
        g[name] = fake;
      }
    },
  };
}

/**
 * Let queued microtasks run (the engine schedules with queueMicrotask). How
 * many rounds a `tick` flushes is incidental: a scenario should not
 * checkpoint mid-chain and call the result a contract.
 */
async function flushMicrotasks(rounds = 50): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((resolve) => queueMicrotask(resolve));
  }
}

/** The step as it appears in the trace (functions by label only). */
function describeStep(step: Step): Json {
  if (step.op === "run" || step.op === "twin") {
    return { op: "run", label: step.label };
  }

  return normalize(step);
}

function setPath(system: AnySystem, key: string, value: unknown): void {
  // "ns.key" addresses a namespaced fact; a plain key a single-module fact.
  const dot = key.indexOf(".");
  if (dot > 0) {
    system.facts[key.slice(0, dot)][key.slice(dot + 1)] = value;
  } else {
    system.facts[key] = value;
  }
}

/** Await `promise` while advancing fake time until it settles (bounded). */
async function drive(promise: Promise<unknown>, rec: Recorder, where: string) {
  let done = false;
  promise.then(
    () => {
      done = true;
    },
    (error: unknown) => {
      done = true;
      rec.push({ k: "threw", where, error: normalize(error) });
    },
  );
  for (let i = 0; i < 500 && !done; i++) {
    await flushMicrotasks();
    if (done) {
      break;
    }
    if (vi.getTimerCount() === 0) {
      // Nothing scheduled on the fake clock: the promise waits on real
      // async work (WebCrypto in snapshot signing). Give the real event
      // loop a bounded number of turns before calling it stalled.
      // Bounded by real time, not turn count: WebCrypto runs on the
      // threadpool and its latency grows under CI load.
      const deadline = realNow() + REAL_ASYNC_BUDGET_MS;
      for (let turn = 0; !done && realNow() < deadline; turn++) {
        await new Promise<void>((resolve) =>
          turn < 100 ? realSetImmediate(resolve) : realSetTimeout(resolve, 1),
        );
        await flushMicrotasks(5);
      }
      if (done) {
        continue;
      }
      rec.push({ k: "threw", where, error: "stalled: no timers left" });
      break;
    }
    await vi.advanceTimersToNextTimerAsync();
  }
  if (!done) {
    rec.push({ k: "threw", where, error: "stalled: 500 timer jumps" });
  }
}

/**
 * `system.settle()`, then the shared wait (`waitOutBatches`) when the case
 * has one: a `settle` step's main system, or a `twin` step's second system
 * (Jason, 2026-11-07: "One shared wait (Recommended)"; a twin's settle() is
 * judged as a main settle step's is, L7 follow-ups). Returns whether
 * `settle()` resolved (a rejection is recorded as thrown at `where`).
 */
async function settleShared(
  system: AnySystem,
  ctx: BuildContext,
  rec: Recorder,
  drain: { run: DrainRun; at: number } | undefined,
  where: string,
): Promise<boolean> {
  const settled = Promise.resolve(system.settle());
  let resolved = true;
  settled.catch(() => {
    resolved = false;
  });
  // v2's attached work, read the instant its settle() settles: this
  // handler is registered before `drive`'s, so it runs first.
  let attached: string | false | undefined;
  if (drain?.run.v2) {
    const read = () => {
      attached = drain.run.rule.attached?.(ctx, system) ?? false;
    };
    settled.then(read, read);
  }
  await drive(settled, rec, where);
  if (drain) {
    await waitOutBatches(drain.run, system, ctx, drain.at, attached);
  }

  return resolved;
}

async function apply(
  step: Step,
  system: AnySystem,
  ctx: BuildContext,
  rec: Recorder,
  snapshots: Map<string, unknown>,
  drain: { run: DrainRun; at: number } | undefined,
): Promise<void> {
  // Values a step hands the engine are copied per run: the engine may keep
  // and mutate what it is given (1.35 lets an effect push into a stored
  // array), and a shared step value would carry that into the next run.
  switch (step.op) {
    case "dispatch":
      system.dispatch(structuredClone(step.event));
      break;
    case "set":
      setPath(system, step.key, structuredClone(step.value));
      break;
    case "batch":
      system.batch(() => {
        for (const [key, value] of step.writes) {
          setPath(system, key, structuredClone(value));
        }
      });
      break;
    case "advance":
      await vi.advanceTimersByTimeAsync(step.ms);
      break;
    case "tick":
      await flushMicrotasks();
      break;
    case "settle":
      await settleShared(system, ctx, rec, drain, "settle");
      rec.checkpoint("settle");
      break;
    case "twin": {
      let twin: AnySystem;
      try {
        twin = step.open(system, ctx);
      } catch (error) {
        rec.push({ k: "threw", where: step.label, error: normalize(error) });
        break;
      }
      if (await settleShared(twin, ctx, rec, drain, step.label)) {
        await drive(Promise.resolve(step.close(twin, ctx)), rec, step.label);
      }
      break;
    }
    case "checkpoint":
      rec.checkpoint(step.label);
      break;
    case "start":
      await drive(Promise.resolve(system.start()), rec, "start");
      break;
    case "stop":
      await drive(Promise.resolve(system.stop()), rec, "stop");
      break;
    case "destroy":
      await drive(Promise.resolve(system.destroy()), rec, "destroy");
      rec.push({ k: "timers", at: "destroy", pending: vi.getTimerCount() });
      break;
    case "back":
      system.history.goBack(step.steps);
      break;
    case "forward":
      system.history.goForward(step.steps);
      break;
    case "snapshot":
      snapshots.set(step.label, system.getSnapshot());
      break;
    case "restore":
      system.restore(snapshots.get(step.label));
      break;
    case "run":
      await drive(Promise.resolve(step.fn(system, ctx)), rec, step.label);
      break;
  }
}

/** Run one scenario on one engine and return its trace. */
export async function runOn(
  engine: EngineHandle,
  def: ScenarioDef,
): Promise<TraceEntry[]> {
  return (await runBudgeted(engine, def)).trace;
}

export interface BudgetedRun {
  trace: TraceEntry[];
  /** Timer callbacks the run made (at most the budget + 1). */
  fired: number;
  /** The run passed the budget: its trace is cut short and not compared. */
  runaway: boolean;
  /** For a runaway, the trace's length when the budget ran out. */
  runawayAt?: number;
  /**
   * The trace's length just before the run's timer callback number
   * `referenceFired + 1` ran: every record at a lower index was emitted
   * while the run had made no more timer callbacks than the reference made
   * in its whole settled run. Every record a loop emits once it has
   * outworked the reference is at this index or later. Set for every
   * runaway (its count passes the limit, which the reference's does not).
   */
  pastReferenceAt?: number;
  /** `settle` steps at which a 1.35 run's clock advanced in the shared wait. */
  drained: number;
  /** `settle` steps at which v2's clock advanced in the shared wait. */
  drainedDetached: number;
  /** Each `settle` step's wait (`SettleWait`), in step order. */
  waits: SettleWait[];
  /**
   * The wait stalled, or (1.35's line) a batch was still live at its cap:
   * the case fails, except on the reference's first run past its cap
   * (`drainPastBound`).
   */
  drainProblem?: string;
  /**
   * A batch was still live at the shared wait's cap (not a stall). On the
   * reference's first run the case never settles on 1.35 and is discarded
   * (`ScenarioResult.neverSettles`).
   */
  drainPastBound?: boolean;
}

/** What a run's shared wait did, for `BudgetedRun`. */
function waitSummary(
  drain: DrainRun | undefined,
): Pick<
  BudgetedRun,
  "drained" | "drainedDetached" | "waits" | "drainProblem" | "drainPastBound"
> {
  const waits = drain?.waits ?? [];
  const waited = waits.filter((w) => w.waited).length;
  const live = firstLive(waits);
  // On 1.35's line a batch live at the cap is the run's own problem; v2's
  // is judged against the reference's (`runScenario`).
  const pastBound = live !== undefined && drain?.v2 === false;

  return {
    drained: drain && !drain.v2 ? waited : 0,
    drainedDetached: drain?.v2 ? waited : 0,
    waits,
    drainProblem:
      drain?.problem ??
      (pastBound
        ? `the shared wait at step ${live.step} passed its cap: ${live.live}`
        : undefined),
    drainPastBound: pastBound,
  };
}

/**
 * Run one scenario on one engine under a timer-callback budget.
 * `referenceFired`, the reference's total, sets `pastReferenceAt`.
 */
export async function runBudgeted(
  engine: EngineHandle,
  def: ScenarioDef,
  limit = def.budget ?? RUN_BUDGET,
  referenceFired = limit,
  targets: ReadonlyMap<number, number> = new Map(),
  judge: ReadonlySet<number> = new Set(),
  cuts: ReadonlyMap<number, number> = new Map(),
): Promise<BudgetedRun> {
  const rec = createRecorder();
  // Everything that makes a run deterministic, and everything that captures
  // what the engine prints, goes in before the engine loads.
  vi.useFakeTimers({ now: 0, toFake: [...FAKED] });
  const budget = installBudget(limit, referenceFired, () => rec.trace.length);
  const drain: DrainRun | undefined =
    def.settleDrain && (drains(engine) || drainsDetached(engine))
      ? {
          rule: def.settleDrain,
          targets,
          judge,
          waits: [],
          v2: drainsDetached(engine),
          mark: () => rec.trace.length,
          cuts,
          pastBudget: () => budget.state.exceeded,
        }
      : undefined;
  const random = vi
    .spyOn(Math, "random")
    .mockImplementation(seededRandom(def.seed ?? seedOf(def.name)));
  const consoles = CONSOLE_LEVELS.map((level) =>
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      rec.push({ k: "console", level, args: args.map((a) => normalize(a)) });
    }),
  );
  // A rejection nobody handles (the "throw" boundary strategy rethrows into
  // the engine's own promise) is behaviour too: record it, and keep it from
  // vitest, which would otherwise report it against whatever test runs next.
  const vitestHandlers = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  const onUnhandled = (reason: unknown) => {
    rec.push({ k: "unhandled", error: normalize(reason) });
  };
  process.on("unhandledRejection", onUnhandled);
  let system: AnySystem;
  let destroyed = false;
  try {
    const core = await engine.load();
    const ctx: BuildContext = {
      core,
      plugins: (await engine.loadPlugins()) ?? {},
      entries: await engine.loadEntries(),
      features: await engine.loadFeatures(),
      handles: {},
      external: (data) => rec.external(data),
    };
    try {
      const config = def.build(ctx);
      const plugins = (config.plugins as unknown[] | undefined) ?? [];
      // On core-next, the 2.0 features as option values (diff/features.ts).
      const made = featureOptions(
        { ...config, plugins: [...plugins, rec.plugin] },
        ctx.features,
      );
      system = def.create
        ? def.create(made, ctx)
        : core.createSystem(made as never);
      if (def.view) {
        const view = def.view;
        const made_ = system;
        rec.view = () => view(made_, ctx);
      }
      record(system, {
        recorder: rec,
        derivations: def.observeDerivations !== false,
      });
    } catch (error) {
      rec.push({ k: "threw", where: "createSystem", error: normalize(error) });

      return {
        trace: rec.trace,
        fired: budget.state.fired,
        runaway: budget.state.exceeded,
        runawayAt: budget.state.at,
        pastReferenceAt: budget.state.pastAt,
        drained: 0,
        drainedDetached: 0,
        waits: [],
      };
    }
    const snapshots = new Map<string, unknown>();
    for (const [i, step] of def.steps.entries()) {
      rec.push({ k: "step", i, step: describeStep(step) });
      let pending: Promise<void>;
      try {
        pending = apply(
          step,
          system,
          ctx,
          rec,
          snapshots,
          drain && { run: drain, at: i },
        );
      } catch (error) {
        pending = Promise.reject(error);
      }
      // Everything recorded so far happened inside the step's call.
      rec.push({ k: "async", i });
      try {
        await pending;
      } catch (error) {
        rec.push({ k: "threw", where: `step ${i}`, error: normalize(error) });
      }
      if (step.op === "destroy") {
        destroyed = true;
      }
    }
    await flushMicrotasks();
    if (!destroyed) {
      rec.checkpoint("end");
    }
  } finally {
    if (system && !destroyed) {
      // Stop timers and resolvers so nothing leaks into the next run.
      await drive(Promise.resolve(system.destroy()), rec, "teardown");
      rec.push({ k: "timers", at: "teardown", pending: vi.getTimerCount() });
    }
    // Node reports an unhandled rejection after the macrotask it happened
    // in; give it one before the handlers go back.
    await new Promise<void>((resolve) => realSetImmediate(resolve));
    process.off("unhandledRejection", onUnhandled);
    for (const handler of vitestHandlers) {
      process.on("unhandledRejection", handler);
    }
    rec.detach();
    for (const spy of consoles) {
      spy.mockRestore();
    }
    random.mockRestore();
    budget.uninstall();
    vi.clearAllTimers();
    vi.useRealTimers();
  }

  return {
    trace: rec.trace,
    fired: budget.state.fired,
    runaway: budget.state.exceeded,
    runawayAt: budget.state.at,
    pastReferenceAt: budget.state.pastAt,
    ...waitSummary(drain),
  };
}

// ---------------------------------------------------------------------------
// Reporting

function short(entry: TraceEntry | undefined): string {
  if (!entry) {
    return "(none)";
  }
  const text = JSON.stringify(entry);

  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

function describeDifference(d: Difference): string {
  const where = `${d.stream} "${d.kind}" in step ${d.step} (${d.phase})`;
  switch (d.op) {
    case "missing":
      return `${where}: missing on ${d.engine}`;
    case "extra":
      return `${where}: extra on ${d.engine}`;
    case "changed":
      return `${where}: ${d.path} differs on ${d.engine}`;
    case "moved":
      return `${where}: moved to step ${d.step + 1} on ${d.engine}`;
  }
}

/** A readable report: each difference, the first with context on each side. */
export function formatReport(
  name: string,
  title: string,
  differences: Difference[],
  reference: TraceEntry[],
  candidates: Record<string, TraceEntry[]>,
  referenceLabel: string,
): string {
  if (differences.length === 0) {
    return "";
  }
  const first = differences[0] as Difference;
  const candidate = candidates[first.engine] ?? [];
  const lines = [
    `${title} in scenario "${name}": ${differences.length} difference(s)`,
    `first: ${describeDifference(first)}`,
  ];
  if (first.op === "changed") {
    lines.push(
      `  ${referenceLabel}: ${JSON.stringify(first.reference)}`,
      `  ${first.engine}: ${JSON.stringify(first.candidate)}`,
    );
  }
  lines.push("", "context:");
  const around = (
    trace: TraceEntry[],
    at: number | undefined,
    label: string,
  ) => {
    if (at === undefined) {
      return;
    }
    for (let i = Math.max(0, at - 3); i <= at + 1 && i < trace.length; i++) {
      lines.push(`${i === at ? ">" : " "} ${label} [${i}] ${short(trace[i])}`);
    }
  };
  around(reference, first.at.reference, referenceLabel);
  around(candidate, first.at.candidate, first.engine);
  if (differences.length > 1) {
    lines.push("", "others:");
    for (const d of differences.slice(1, 12)) {
      lines.push(`  ${describeDifference(d)}`);
    }
    if (differences.length > 12) {
      lines.push(`  … ${differences.length - 12} more`);
    }
  }

  return lines.join("\n");
}

/**
 * The step of the record the engine under test made: a difference's `step`
 * is the reference's, and a `moved` record is one step later on the engine
 * (`by` 1, the default) or one step earlier (`by` -1), so `during` reads
 * that step for it.
 */
function engineStep(d: Difference): number {
  return d.op === "moved" ? d.step + (d.by ?? 1) : d.step;
}

/** The value at `path` (`a.b[0].c`) in `value`. */
export function valueAt(
  value: Json | undefined,
  path: string,
): Json | undefined {
  let v: Json | undefined = value;
  for (const part of path
    .split(/\.|\[(\d+)\]/)
    .filter((x) => x !== undefined && x !== "")) {
    if (v === null || typeof v !== "object") {
      return undefined;
    }
    v = Array.isArray(v)
      ? v[Number(part)]
      : (v as Record<string, Json | undefined>)[part];
  }

  return v;
}

/** A difference's own record: the engine's for an extra, else the reference's. */
const ownRecord = (d: Difference): Json | undefined =>
  d.op === "extra" ? d.candidate : d.reference;

/**
 * What `requires.same` reads on the covered difference `d`: its own record,
 * or for a `changed` difference (two records the comparison paired) 1.35's
 * whole record (`Difference.record`), the half an unpaired record of the
 * engine would have paired with. A changed difference without it (a hand
 * scenario's) reads as undefined, and so is never covered.
 */
export const pairedHalf = (d: Difference): Json | undefined =>
  d.op === "changed" ? d.record : ownRecord(d);

/**
 * 1.35's record of a `changed` pair as the difference it would be had the
 * comparison left it unpaired: op `missing`, at 1.35's place, with the
 * pair's markers (`extraCancelOf`).
 */
export function unpairedHalf(d: Difference): Difference {
  const {
    path: _path,
    candidate: _candidate,
    record,
    candidateRecord: _candidateRecord,
    mispaired: _mispaired,
    ...rest
  } = d;

  return {
    ...rest,
    op: "missing",
    ...(record === undefined ? {} : { reference: record }),
    at: d.at.reference === undefined ? {} : { reference: d.at.reference },
    where:
      d.where.reference === undefined ? {} : { reference: d.where.reference },
  } as Difference;
}

/**
 * Whether `div` covers difference `d` of scenario `name`. An entry with
 * `when` covers only in a fuzz case whose `triggers` include every one it
 * lists: never in a hand scenario, nor in a case without a trigger set.
 * `entries` is the whole list `div` is from: only an entry with
 * `extraCancelOf` or `mispairedBy` reads it, for the entries it names.
 */
export function covers(
  div: Divergence,
  name: string,
  d: Difference,
  triggers?: readonly string[],
  steps?: ReadonlyMap<number, string>,
  context?: readonly Difference[],
  entries?: readonly Divergence[],
  explained?: readonly Difference[],
): boolean {
  return (
    div.scenario === name &&
    (div.counterFollows !== true ||
      (name === FUZZ_SCENARIO &&
        explained !== undefined &&
        counterExplained(d, explained, steps))) &&
    (div.snapshotFollows !== true ||
      (name === FUZZ_SCENARIO &&
        explained !== undefined &&
        historyFollows(d, explained, steps))) &&
    (div.when === undefined ||
      (name === FUZZ_SCENARIO &&
        triggers !== undefined &&
        div.when.every((t) => triggers.includes(t)))) &&
    (div.when?.includes(PAUSE_KEPT_TRIGGER) !== true ||
      div.snapshotFollows === true ||
      pauseKept(steps, engineStep(d))) &&
    (div.during === undefined ||
      (name === FUZZ_SCENARIO && steps?.get(engineStep(d)) === div.during)) &&
    div.stream === d.stream &&
    (div.kind === d.kind || (div.kind === "*" && d.stream === "notify")) &&
    (div.engine === undefined || div.engine === d.engine) &&
    (div.step === undefined || div.step === d.step) &&
    (div.op === undefined || div.op === d.op) &&
    (div.path === undefined ||
      (d.path !== undefined &&
        (d.path === div.path ||
          d.path.startsWith(`${div.path}.`) ||
          d.path.startsWith(`${div.path}[`)))) &&
    (div.excuses === undefined || div.excuses.some((x) => names(x, d))) &&
    (div.repeats !== true ||
      (name === FUZZ_SCENARIO && d.op === "missing" && d.repeat === true)) &&
    (div.op !== "moved" ||
      (div.beforeRead === true
        ? name === FUZZ_SCENARIO && d.beforeRead === true && (d.by ?? 1) <= -1
        : d.beforeRead !== true && (div.by ?? 1) === (d.by ?? 1))) &&
    (div.acrossChangeset !== true ||
      (name === FUZZ_SCENARIO &&
        d.op === "changed" &&
        d.acrossChangeset === true)) &&
    (div.fromChangesetEnd !== true ||
      (name === FUZZ_SCENARIO &&
        d.op === "changed" &&
        d.fromChangesetEnd === true)) &&
    (div.afterRetryWrite !== true ||
      (name === FUZZ_SCENARIO &&
        d.op === "missing" &&
        d.afterRetryWrite === true)) &&
    (div.afterPausedThrow !== true ||
      (name === FUZZ_SCENARIO && d.afterPausedThrow === true)) &&
    (div.staleLed !== true ||
      (name === FUZZ_SCENARIO &&
        (d.op === "changed" || d.op === "extra") &&
        d.staleLed === true)) &&
    (div.same === undefined ||
      (d.op === "moved" &&
        valueAt(d.reference, div.same) !== undefined &&
        JSON.stringify(valueAt(d.reference, div.same)) ===
          JSON.stringify(valueAt(d.candidate, div.same)))) &&
    (div.stale !== true || (name === FUZZ_SCENARIO && d.stale === true)) &&
    (div.afterMet !== true ||
      (name === FUZZ_SCENARIO && d.op === "missing" && d.afterMet === true)) &&
    (div.afterError !== true ||
      (name === FUZZ_SCENARIO &&
        d.op === "missing" &&
        d.afterError === true)) &&
    (div.afterCancel !== true ||
      (name === FUZZ_SCENARIO &&
        (d.op === "missing" || d.op === "changed") &&
        d.afterCancel === true)) &&
    (div.mispaired !== true ||
      (name === FUZZ_SCENARIO &&
        (d.op === "missing" || d.op === "changed") &&
        d.mispaired === true)) &&
    (div.extraCancelOf === undefined ||
      (name === FUZZ_SCENARIO &&
        d.op === "changed" &&
        d.mispaired === true &&
        (entries ?? []).some(
          (e) =>
            div.extraCancelOf?.includes(e.id) === true &&
            e.op === "missing" &&
            e.mispaired === undefined &&
            e.extraCancelOf === undefined &&
            e.requires === undefined &&
            covers(e, name, unpairedHalf(d), triggers, steps, context),
        ))) &&
    (div.mispairedBy === undefined ||
      (name === FUZZ_SCENARIO &&
        d.op === "missing" &&
        d.mispaired === true &&
        (context ?? []).some(
          (pair) =>
            pair.op === "changed" &&
            pair.mispaired === true &&
            pair.engine === d.engine &&
            pair.stream === d.stream &&
            pair.kind === d.kind &&
            pair.step === d.step &&
            pair.phase === d.phase &&
            canceledIdOf(pair.candidateRecord) === canceledIdOf(d.reference) &&
            sameAsCompared(d.reference, pair.candidateRecord) &&
            (entries ?? []).some(
              (e) =>
                div.mispairedBy?.includes(e.id) === true &&
                e.op === "changed" &&
                e.extraCancelOf !== undefined &&
                covers(e, name, pair, triggers, steps, context, entries),
            ),
        ))) &&
    (div.reportedTwice !== true ||
      (name === FUZZ_SCENARIO &&
        (d.op === "missing" || d.op === "changed") &&
        d.reportedTwice === true)) &&
    (div.secondReportOf === undefined ||
      (name === FUZZ_SCENARIO &&
        d.op === "changed" &&
        d.reportedTwice === true &&
        (entries ?? []).some(
          (e) =>
            div.secondReportOf?.includes(e.id) === true &&
            e.op === "missing" &&
            e.reportedTwice === true &&
            e.secondReportOf === undefined &&
            e.requires === undefined &&
            covers(e, name, unpairedHalf(d), triggers, steps, context),
        ))) &&
    (div.bound === undefined || admits(div.bound, d)) &&
    (div.requires === undefined ||
      (name === FUZZ_SCENARIO && meets(div.requires, d, context ?? []))) &&
    (div.swapOf === undefined ||
      (name === FUZZ_SCENARIO &&
        swapped(
          div,
          name,
          d,
          triggers,
          steps,
          context ?? [],
          entries ?? [],
        ))) &&
    (div.afterOp === undefined ||
      (name === FUZZ_SCENARIO &&
        [...(steps ?? new Map<number, string>())].some(
          ([i, op]) =>
            (typeof div.afterOp === "string"
              ? op === div.afterOp
              : div.afterOp?.includes(op) === true) && i < d.step,
        )))
  );
}

/** The `$error` of an onError or onErrorRecovery record's first argument. */
function reportedError(
  record: Json | undefined,
):
  | { message?: Json; sourceId?: Json; source?: Json; recoverable?: Json }
  | undefined {
  const r = record as { k?: Json; args?: Json[] } | null | undefined;
  if (r === null || typeof r !== "object" || r.k !== "hook") {
    return undefined;
  }
  const first = r.args?.[0] as { $error?: Json } | null | undefined;
  const error =
    first === null || typeof first !== "object" ? undefined : first.$error;

  return error === null || typeof error !== "object" || Array.isArray(error)
    ? undefined
    : (error as { message?: Json; sourceId?: Json });
}

/**
 * Whether `d` is one half of a swap (`Divergence.swapOf`; the L13 gate's
 * finish, deep seed 24301): a `changed` pair at `args[0].$error.sourceId`
 * of two recoverable derivation errors with the same message and different
 * derivations, where `context` holds, in the same step and of the same
 * kind, the opposite pair (the engine's derivation on 1.35, 1.35's on the
 * engine, that message) covered by a listed entry of op `changed`, and an
 * extra console warning covered by a listed entry of op `extra`. A listed
 * entry with `swapOf` of its own never counts.
 */
function swapped(
  div: Divergence,
  name: string,
  d: Difference,
  triggers: readonly string[] | undefined,
  steps: ReadonlyMap<number, string> | undefined,
  context: readonly Difference[],
  entries: readonly Divergence[],
): boolean {
  const own = reportedError(d.record);
  const theirs = reportedError(d.candidateRecord);
  const derivationError = (e: ReturnType<typeof reportedError>) =>
    e !== undefined &&
    e.source === "derivation" &&
    e.recoverable === true &&
    typeof e.sourceId === "string" &&
    typeof e.message === "string";
  if (
    d.op !== "changed" ||
    d.path !== "args[0].$error.sourceId" ||
    own === undefined ||
    theirs === undefined ||
    !derivationError(own) ||
    !derivationError(theirs) ||
    own.message !== theirs.message ||
    own.sourceId === theirs.sourceId
  ) {
    return false;
  }
  const by = (x: Difference, op: Difference["op"]) =>
    entries.some(
      (e) =>
        div.swapOf?.includes(e.id) === true &&
        e.op === op &&
        e.swapOf === undefined &&
        covers(e, name, x, triggers, steps, context, entries),
    );
  const here = (x: Difference) =>
    x !== d && x.engine === d.engine && x.step === d.step;
  const opposite = context.some((x) => {
    if (
      !here(x) ||
      x.op !== "changed" ||
      x.stream !== d.stream ||
      x.kind !== d.kind ||
      x.path !== d.path
    ) {
      return false;
    }
    const a = reportedError(x.record);
    const b = reportedError(x.candidateRecord);

    return (
      a !== undefined &&
      b !== undefined &&
      a.sourceId === theirs.sourceId &&
      b.sourceId === own.sourceId &&
      a.message === own.message &&
      b.message === own.message &&
      by(x, "changed")
    );
  });

  return (
    opposite &&
    context.some(
      (x) =>
        here(x) &&
        x.op === "extra" &&
        x.stream === "console" &&
        x.kind === "warn" &&
        by(x, "extra"),
    )
  );
}

/**
 * Whether `context` (one case's differences) holds a difference `req`
 * describes on `d`'s engine, at or before `d` (`Divergence.requires`).
 * Across the two traces only `[step, phase, matched]` orders records, so
 * the same gap counts as at or before.
 */
export function meets(
  req: Requirement,
  d: Difference,
  context: readonly Difference[],
): boolean {
  const at = latestPosition(d);
  if (req.same !== undefined) {
    // Scanned, not memoized as below: only an entry with `same` reads it,
    // and it covers a few watch or compute records a case.
    const want = valueAt(pairedHalf(d), req.same);
    if (want === undefined) {
      return false;
    }
    const key = JSON.stringify(want);

    return context.some(
      (x) =>
        x !== d &&
        x.engine === d.engine &&
        x.stream === req.stream &&
        x.kind === req.kind &&
        x.op === req.op &&
        (req.bound === undefined || admits(req.bound, x)) &&
        JSON.stringify(valueAt(ownRecord(x), req.same as string)) === key &&
        (req.order === "any" ||
          comparePositions(latestPosition(x), at, 3) <= 0),
    );
  }
  // The two earliest differences `req` describes on `d`'s engine (one may
  // be `d` itself, which never counts): whether any is at or before `d` is
  // whether the earliest other one is. Found once per context and entry,
  // not once per difference covered: a runaway case holds over a million
  // differences (deep case 2/2137, 1.7M records on v2), and a scan per
  // difference made its `explain` quadratic.
  const earliest = earliestMeeting(req, context).get(d.engine) ?? [];
  const other = earliest.find((x) => x !== d);

  return (
    other !== undefined &&
    (req.order === "any" || comparePositions(latestPosition(other), at, 3) <= 0)
  );
}

/** Per context (and its length when read) and entry: `earliestMeeting`. */
const MEETING = new WeakMap<
  readonly Difference[],
  { length: number; byReq: Map<Requirement, Map<string, Difference[]>> }
>();

/**
 * The two earliest differences of `context` that `req` describes, by
 * engine: its stream, kind and op, and its `bound` if given, earliest by
 * position (`latestPosition`, as `meets` compares them).
 */
function earliestMeeting(
  req: Requirement,
  context: readonly Difference[],
): Map<string, Difference[]> {
  let memo = MEETING.get(context);
  if (memo === undefined || memo.length !== context.length) {
    memo = { length: context.length, byReq: new Map() };
    MEETING.set(context, memo);
  }
  const known = memo.byReq.get(req);
  if (known) {
    return known;
  }
  const out = new Map<string, Difference[]>();
  for (const x of context) {
    if (
      x.stream !== req.stream ||
      x.kind !== req.kind ||
      x.op !== req.op ||
      (req.bound !== undefined && !admits(req.bound, x))
    ) {
      continue;
    }
    const two = out.get(x.engine) ?? [];
    two.push(x);
    two.sort((p, q) =>
      comparePositions(latestPosition(p), latestPosition(q), 3),
    );
    out.set(x.engine, two.slice(0, 2));
  }
  memo.byReq.set(req, out);

  return out;
}

/**
 * The op of each step of a trace, by the step's index (its `step` records):
 * what an entry's `during` reads (`covers`). Both engines run the same
 * steps, so the reference's trace names them for every engine.
 */
export function stepOps(trace: TraceEntry[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const e of trace) {
    const op = e.k === "step" ? (e.step as { op?: unknown })?.op : undefined;
    if (e.k === "step" && typeof op === "string") {
      out.set(e.i, op === "run" ? (historyOp(e.step) ?? op) : op);
    }
  }

  return out;
}

/**
 * A fuzz history step's op: the model runs each one as a `run` step labelled
 * with the step as JSON (`{"op":"back","steps":1}`), so `during` can name it
 * (lib/fuzz.ts `FUZZ_HISTORY_STEP_OPS`). Any other run step, a hand
 * scenario's among them, stays "run".
 */
function historyOp(step: unknown): string | undefined {
  const label = (step as { label?: unknown })?.label;
  if (typeof label !== "string" || !label.startsWith("{")) {
    return undefined;
  }
  try {
    const op = (JSON.parse(label) as { op?: unknown })?.op;

    return typeof op === "string" && FUZZ_HISTORY_STEP_OPS.includes(op)
      ? op
      : undefined;
  } catch {
    return undefined;
  }
}

/** A difference an entry covered: by which entry, and which of its excuses. */
export interface Covered {
  id: string;
  /** The index in the entry's `excuses`; absent for an entry without. */
  excuse?: number;
  difference: Difference;
}

/** A fuzz case whose comparison an `ends` divergence stopped, on one engine. */
export interface Ended {
  engine: string;
  /** The `ends` divergence that stopped it. */
  id: string;
  /** The difference it covered, where the comparison stopped. */
  at: Difference;
  /** Later differences of that case on that engine, not compared. */
  dropped: number;
}

/**
 * Match one scenario's contract differences to divergences. Each difference
 * is covered by the first entry that covers it (`covers`, with the fuzz
 * case's `triggers`), in file order: covered, it passes and the entry is
 * used; uncovered, it is reported.
 *
 * A fuzz case on one engine also stops at its first difference whose
 * covering entry has `ends: true` (the earliest by `latestPosition`): that
 * difference passes, and the stop covers every stream of the case (Jason,
 * 2026-11-01: "when an approved quirk ends a case, drop every stream's
 * unmatched records after the last record both engines matched before the
 * stop"). A difference is not compared when
 *
 * - it is an unmatched record (missing or extra), in any stream, after the
 *   stop's shared match point: the last record both traces matched before
 *   the stop, across streams (`SharedPoint`, `isPastSharedPoint`,
 *   diff/compare.ts); or
 * - it is past the stop in every trace it is in (`isPastStop`): strictly
 *   after it, or in the same gap as the stop (between the same two matched
 *   records, in either trace). This is how a changed difference (a matched
 *   pair) after the stop is dropped; or
 * - it is a changed difference after the shared match point with either of
 *   its records past the stop in its own trace (`straddlesStop`; Jason,
 *   2026-11-01: "a changed record whose 2.0 half or 1.35 half is past the
 *   stop, and that sits after the shared match point, is dropped, as its two
 *   halves would be if left unpaired").
 *
 * A difference before the shared match point is still matched as usual (and
 * an uncovered one still fails), whatever its stream, as is a changed one
 * with both records before the stop ("A pair with both halves before the
 * stop is still checked, so no difference from before the quirk is
 * hidden"). A row (ay) stop (its entry's `when` lists `navigatedPaused`)
 * still compares a snapshot only 1.35 takes after a later `resume` step,
 * until the next navigation (`resumedAfterStop`): the row keeps the pause
 * "until resume()", no longer. Only an `ends` entry stops, and only in a case
 * with its `when` triggers; each engine is walked on its own, and a hand
 * scenario never stops: there `ends` is just an entry.
 */
export function explain(
  name: string,
  differences: Difference[],
  divergences: Divergence[],
  triggers?: readonly string[],
  steps?: ReadonlyMap<number, string>,
): {
  unexplained: Difference[];
  used: string[];
  ended: Ended[];
  covered: Covered[];
} {
  const coverOf = (d: Difference) =>
    divergences.find((x) =>
      covers(x, name, d, triggers, steps, differences, divergences),
    );
  // How many of its records each excuse has excused so far in this run.
  const spent = new Map<Divergence, number[]>();
  // The first entry that covers `d` and, if it lists excuses, still has
  // one naming `d` below its count (an over-count copy falls through to the
  // next entry, and is unexplained if none takes it).
  const take = (d: Difference): Covered | undefined => {
    for (const div of divergences) {
      if (!covers(div, name, d, triggers, steps, differences, divergences)) {
        continue;
      }
      if (div.excuses === undefined) {
        return { id: div.id, difference: d };
      }
      const counts = spent.get(div) ?? div.excuses.map(() => 0);
      spent.set(div, counts);
      const i = div.excuses.findIndex(
        (x, k) => names(x, d) && (counts[k] as number) < x.count,
      );
      if (i >= 0) {
        counts[i] = (counts[i] as number) + 1;

        return { id: div.id, excuse: i, difference: d };
      }
    }

    return undefined;
  };
  const cuts = new Map<
    string,
    { at: Difference; id: string; keptPause: boolean }
  >();
  if (name === FUZZ_SCENARIO) {
    for (const d of differences) {
      const div = coverOf(d);
      const cut = cuts.get(d.engine);
      if (
        div?.ends === true &&
        (!cut ||
          comparePositions(latestPosition(d), latestPosition(cut.at)) < 0)
      ) {
        cuts.set(d.engine, {
          at: d,
          id: div.id,
          keptPause: div.when?.includes(PAUSE_KEPT_TRIGGER) === true,
        });
      }
    }
  }
  const used = new Set<string>();
  const covered: Covered[] = [];
  const dropped = new Map<string, number>();
  const pastCut = (d: Difference) => {
    const cut = cuts.get(d.engine);

    return (
      cut !== undefined &&
      // A row (ay) stop does not drop a snapshot only 1.35 takes after a
      // later `resume` (`resumedAfterStop`): it is matched like any other.
      !(
        cut.keptPause &&
        d.op === "missing" &&
        d.stream === "hook" &&
        d.kind === "onSnapshot" &&
        resumedAfterStop(steps, cut.at.step, d.step)
      ) &&
      (isPastSharedPoint(d, cut.at) ||
        isPastStop(d, cut.at) ||
        straddlesStop(d, cut.at) ||
        sameRecord(d, cut.at))
    );
  };
  const twins = shiftedTwins(differences, pastCut);
  const firstPass = differences.filter((d) => {
    if (pastCut(d) || twins.has(d)) {
      dropped.set(d.engine, (dropped.get(d.engine) ?? 0) + 1);

      return false;
    }
    const c = take(d);
    if (c) {
      used.add(c.id);
      covered.push(c);

      return false;
    }

    return true;
  });
  // The plugin-counter rule (`Divergence.counterFollows`): a counter is
  // read against the records the first pass explained, never the other
  // way round, so no counter entry excuses a record.
  // The history-record rule (`Divergence.snapshotFollows`) is read the
  // same way, against the first pass's records of its own group's entries
  // only (row (ay)'s missing snapshots).
  const firstCovered = [...covered];
  const explainedRecords = firstCovered.map((c) => c.difference);
  const groupOf = new Map(divergences.map((x) => [x.id, x.group]));
  const explainedBy = (x: Divergence) =>
    x.snapshotFollows === true
      ? firstCovered
          .filter((c) => x.group !== undefined && groupOf.get(c.id) === x.group)
          .map((c) => c.difference)
      : explainedRecords;
  const unexplained =
    name === FUZZ_SCENARIO &&
    firstPass.length > 0 &&
    divergences.some(
      (x) => x.counterFollows === true || x.snapshotFollows === true,
    )
      ? firstPass.filter((d) => {
          const div = divergences.find(
            (x) =>
              (x.counterFollows === true || x.snapshotFollows === true) &&
              covers(
                x,
                name,
                d,
                triggers,
                steps,
                differences,
                divergences,
                explainedBy(x),
              ),
          );
          if (div) {
            used.add(div.id);
            covered.push({ id: div.id, difference: d });

            return false;
          }

          return true;
        })
      : firstPass;

  return {
    unexplained,
    used: [...used],
    covered,
    ended: [...cuts].map(([engine, { at, id }]) => ({
      engine,
      id,
      at,
      dropped: dropped.get(engine) ?? 0,
    })),
  };
}

/** The hook a counter difference counts and its key (`PLUGIN_COUNTERS`). */
export function counterOf(
  d: Difference,
): { hook: string; key?: string } | undefined {
  const sections = PLUGIN_COUNTERS[d.kind];
  if (
    sections === undefined ||
    d.stream !== "external" ||
    d.op !== "changed" ||
    typeof d.path !== "string"
  ) {
    return undefined;
  }
  const snapshot = (d.record as { data?: Json[] } | undefined)?.data?.[1];
  for (const [section, fields] of Object.entries(sections)) {
    for (const [field, hook] of Object.entries(fields)) {
      if (section === "reconcile") {
        if (d.path === `data[1].${section}.${field}`) {
          return { hook };
        }
        continue;
      }
      const keyed = (snapshot as Record<string, Json> | null | undefined)?.[
        section
      ];
      if (keyed === null || typeof keyed !== "object") {
        continue;
      }
      for (const key of Object.keys(keyed)) {
        if (d.path === `data[1].${section}.${key}.${field}`) {
          return { hook, key };
        }
      }
    }
  }

  return undefined;
}

/**
 * Whether the records already explained in a case (`explained`: the
 * differences other entries covered) account exactly for a plugin
 * counter's difference `d` (`Divergence.counterFollows`; the owner's
 * "Counters follow approved records (Recommended)", 2026-11-26). Counted:
 * each explained record of the counter's hook kind and key, on `d`'s
 * engine, each record once (a changed pair is two records, one per side),
 * before the counter's own record in that side's trace, and after the
 * last `destroy` or `twin` step before it (the plugin resets on
 * `onDestroy`; a twin's records are not the system's). 1.35's records
 * (missing, and 1.35's half of a changed pair) count for 1.35, the
 * engine's (extra, the engine's half) for the engine. The counter may
 * differ only by that net count, in its direction: a counter off by more
 * or less, the other way, or with no explained record behind it, is not
 * excused, and neither is a counter `PLUGIN_COUNTERS` does not list.
 */
export function counterExplained(
  d: Difference,
  explained: readonly Difference[],
  steps?: ReadonlyMap<number, string>,
): boolean {
  const counter = counterOf(d);
  const atRef = d.at.reference;
  const atCand = d.at.candidate;
  if (
    counter === undefined ||
    typeof d.reference !== "number" ||
    typeof d.candidate !== "number" ||
    atRef === undefined ||
    atCand === undefined
  ) {
    return false;
  }
  let after = -1;
  for (const [i, op] of steps ?? new Map<number, string>()) {
    if ((op === "destroy" || op === "twin") && i <= d.step && i > after) {
      after = i;
    }
  }
  const counts = (record: Json | undefined) => {
    const r = record as Record<string, Json> | null | undefined;
    if (r === null || typeof r !== "object" || r.k !== "hook") {
      return false;
    }
    if (r.hook !== counter.hook) {
      return false;
    }

    return (
      counter.key === undefined ||
      (r.args as Json[] | undefined)?.[0] === counter.key
    );
  };
  const seen = new Set<string>();
  let reference = 0;
  let candidate = 0;
  for (const x of explained) {
    if (
      x.engine !== d.engine ||
      x.stream !== "hook" ||
      x.kind !== counter.hook ||
      x.step <= after ||
      (x.op !== "missing" && x.op !== "extra" && x.op !== "changed")
    ) {
      continue;
    }
    const pair = `${x.at.reference}|${x.at.candidate}`;
    if (seen.has(pair)) {
      continue;
    }
    seen.add(pair);
    const own =
      x.op === "missing"
        ? x.reference
        : x.op === "changed"
          ? x.record
          : undefined;
    const theirs =
      x.op === "extra"
        ? x.candidate
        : x.op === "changed"
          ? x.candidateRecord
          : undefined;
    if (
      own !== undefined &&
      x.at.reference !== undefined &&
      x.at.reference < atRef &&
      counts(own)
    ) {
      reference++;
    }
    if (
      theirs !== undefined &&
      x.at.candidate !== undefined &&
      x.at.candidate < atCand &&
      counts(theirs)
    ) {
      candidate++;
    }
  }
  const net = reference - candidate;

  return net !== 0 && d.reference - d.candidate === net;
}

/** The trigger of row (ay)'s entries (diff/fuzz/model.ts `navigatedPaused`). */
export const PAUSE_KEPT_TRIGGER = "navigatedPaused";

/** The fuzz steps that restore a snapshot (model.ts `NAVIGATIONS`). */
const NAVIGATION_OPS: ReadonlySet<string> = new Set([
  "back",
  "forward",
  "goTo",
  "replay",
  "roundtrip",
]);

/**
 * Whether row (ay)'s kept pause is in force at fuzz step `step`: a
 * navigation step at or before it ran while a `pause` step's pause was
 * set, and no `resume` step has run since, up to and including `step`
 * itself. Row (ay) keeps the pause "until resume()", so its entries excuse
 * nothing from the `resume` step on (the L12 principal review, 2026-11-27:
 * a planted "resume() does not clear a navigation-restored pause" passed,
 * since the trigger `navigatedPaused` reads the whole case). `covers`
 * reads it for every entry whose `when` lists `navigatedPaused`, bar the
 * history-record rule (`snapshotFollows`), whose record still shows the
 * kept pause's missing snapshots after a resume and which counts only
 * snapshots of steps where this holds (`historyFollows`). Without the
 * case's steps nothing is excused.
 */
export function pauseKept(
  steps: ReadonlyMap<number, string> | undefined,
  step: number,
): boolean {
  if (steps === undefined) {
    return false;
  }
  let paused = false;
  let kept = false;
  for (const [i, op] of [...steps].sort((a, b) => a[0] - b[0])) {
    if (i > step) {
      break;
    }
    if (op === "pause") {
      paused = true;
    } else if (op === "resume") {
      paused = false;
      kept = false;
    } else if (paused && NAVIGATION_OPS.has(op)) {
      kept = true;
    }
  }

  return kept;
}

/**
 * Whether a row (ay) stop (an `ends` entry whose `when` lists
 * `navigatedPaused`, at fuzz step `stop`) no longer drops a snapshot that
 * only 1.35 takes in step `step`: a `resume` step ran after the stop, at
 * or before `step`, and no navigation, `destroy`, `twin` or `restore` step
 * ran after the stop up to `step`. Until one of those the engines hold the
 * same facts and, once resumed, neither is paused, so each write takes a
 * snapshot on both: one that 2.0 lacks there is not row (ay)'s (the L12
 * principal review, 2026-11-27). After a navigation the engines may stand
 * on different snapshots (1.35 has one more), so the stop drops as before.
 */
export function resumedAfterStop(
  steps: ReadonlyMap<number, string> | undefined,
  stop: number,
  step: number,
): boolean {
  let resumed = false;
  for (const [i, op] of [...(steps ?? [])].sort((a, b) => a[0] - b[0])) {
    if (i <= stop) {
      continue;
    }
    if (i > step) {
      break;
    }
    if (
      NAVIGATION_OPS.has(op) ||
      op === "destroy" ||
      op === "twin" ||
      op === "restore"
    ) {
      return false;
    }
    if (op === "resume") {
      resumed = true;
    }
  }

  return resumed;
}

/** The fields of a fuzz history record `historyFollows` reads. */
function historyOf(
  record: Json | undefined,
): { ids: number[]; index: number; length: number } | undefined {
  const h = (record as { data?: Json[] } | undefined)?.data?.[1] as
    | Record<string, Json>
    | null
    | undefined;
  if (h === null || typeof h !== "object") {
    return undefined;
  }
  const { ids, index, length } = h;
  if (
    !Array.isArray(ids) ||
    !ids.every((id) => Number.isInteger(id)) ||
    !Number.isInteger(index) ||
    !Number.isInteger(length)
  ) {
    return undefined;
  }

  return {
    ids: ids as number[],
    index: index as number,
    length: length as number,
  };
}

/**
 * Whether the snapshots already explained as missing on the engine
 * (`explained`: the differences row (ay)'s entries covered) account
 * exactly for the difference `d` of a history record's `ids`, `index` or
 * `length` (`Divergence.snapshotFollows`; the owner's "Approve (ay)
 * knock-on, keep going (Recommended)", 2026-11-27). Counted: each explained
 * missing onSnapshot record on `d`'s engine, before the history record in
 * 1.35's trace, in a step after a goTo step that ran while a `pause`
 * step's pause was set (no `resume` since), that goTo after the last
 * `destroy` or `twin` step, and the snapshot's own step before any later
 * `resume` (`pauseKept`). The whole record must then be 1.35's less those
 * snapshots, consistently: 1.35's `ids` without theirs, each later id
 * lowered by the counted ids below it, are the engine's `ids`; `length`
 * and `index` each differ by the number of them in 1.35's `ids`. An index
 * or length off by more or less, an id the counted snapshots do not
 * explain, a case with no paused goTo, and any other field of the record
 * are not excused.
 */
export function historyFollows(
  d: Difference,
  explained: readonly Difference[],
  steps?: ReadonlyMap<number, string>,
): boolean {
  const atRef = d.at.reference;
  if (
    d.stream !== "external" ||
    d.kind !== "history" ||
    d.op !== "changed" ||
    typeof d.path !== "string" ||
    !/^data\[1\]\.(ids(\[\d+\])?|index|length)$/.test(d.path) ||
    atRef === undefined
  ) {
    return false;
  }
  const v1 = historyOf(d.record);
  const v2 = historyOf(d.candidateRecord);
  if (v1 === undefined || v2 === undefined) {
    return false;
  }
  // The first goTo under a pause, after the last destroy or twin step.
  let paused = false;
  let from: number | undefined;
  for (const [i, op] of [...(steps ?? new Map<number, string>())].sort(
    (a, b) => a[0] - b[0],
  )) {
    if (i >= d.step) {
      break;
    }
    if (op === "destroy" || op === "twin") {
      paused = false;
      from = undefined;
    } else if (op === "pause") {
      paused = true;
    } else if (op === "resume") {
      paused = false;
    } else if (op === "goTo" && paused && from === undefined) {
      from = i;
    }
  }
  if (from === undefined) {
    return false;
  }
  const skipped = new Set<number>();
  for (const x of explained) {
    const r = x.reference as { hook?: Json; args?: Json[] } | undefined;
    const id = (r?.args?.[0] as { id?: Json } | null | undefined)?.id;
    if (
      x.engine === d.engine &&
      x.stream === "hook" &&
      x.kind === "onSnapshot" &&
      x.op === "missing" &&
      r?.hook === "onSnapshot" &&
      x.step > from &&
      pauseKept(steps, x.step) &&
      x.at.reference !== undefined &&
      x.at.reference < atRef &&
      typeof id === "number" &&
      Number.isInteger(id)
    ) {
      skipped.add(id);
    }
  }
  const gone = v1.ids.filter((id) => skipped.has(id));
  if (gone.length === 0) {
    return false;
  }
  const rest = v1.ids
    .filter((id) => !skipped.has(id))
    .map((id) => id - [...skipped].filter((s) => s < id).length);

  return (
    JSON.stringify(rest) === JSON.stringify(v2.ids) &&
    v1.length - v2.length === gone.length &&
    v1.index - v2.index === gone.length
  );
}

/**
 * The missing records an `ends` stop drops with their twins: a `missing`
 * difference the stop does not drop, whose equal record (same engine,
 * stream, kind, step and phase, the same record as compared) is an `extra`
 * difference the stop does drop. The record is on both engines, in the
 * same step and phase; it is unpaired only because the alignment, keyed by
 * kind, paired the records around it the other way, and the stop drops the
 * engine's copy as an unmatched record after the shared match point (the
 * owner's rule, 2026-11-01: "drop every stream's unmatched records after the
 * last record both engines matched before the stop"). Quirk a's extra
 * reconcile pass on 2.0 did this (fuzz cases 19:all#25 and 2:all#93: the
 * pass took the place of 1.35's, and its `onResolverComplete` was left
 * unpaired on both engines; the stop dropped only 2.0's). Each extra is
 * twin to one missing record at most. A missing record with no equal extra,
 * or whose equal extra is still compared, is reported as before, so a
 * record one engine lacks still fails. Self-test:
 * diff/self/trace-contract.test.ts.
 */
export function shiftedTwins(
  differences: Difference[],
  pastCut: (d: Difference) => boolean,
): Set<Difference> {
  const key = (d: Difference, record: Json | undefined) =>
    `${d.engine}\u0000${d.stream}\u0000${d.kind}\u0000${d.step}\u0000${d.phase}\u0000${JSON.stringify(record)}`;
  const extras = new Map<string, Difference[]>();
  for (const d of differences) {
    if (d.op === "extra" && pastCut(d)) {
      const k = key(d, d.candidate);
      extras.set(k, [...(extras.get(k) ?? []), d]);
    }
  }
  const out = new Set<Difference>();
  if (extras.size === 0) {
    return out;
  }
  for (const d of differences) {
    if (d.op !== "missing" || pastCut(d)) {
      continue;
    }
    const list = extras.get(key(d, d.reference));
    if (list && list.length > 0) {
      list.shift();
      out.add(d);
    }
  }

  return out;
}

/**
 * Whether `d` is another field of a changed stop's own record pair: a
 * `changed` difference at another path of the same two records. The stop's
 * record is where the approved quirk shows, so its other fields are part of
 * that difference, not compared on their own (L7 follow-ups, deep case
 * 24301/4050). A move's fields are not: a move covers only the step, and
 * each field that differs is still compared (`fileMoves`). Self-test:
 * diff/self/l7-followups.test.ts.
 */
export function sameRecord(d: Difference, stop: Difference): boolean {
  return (
    d !== stop &&
    d.op === "changed" &&
    stop.op === "changed" &&
    d.engine === stop.engine &&
    d.stream === stop.stream &&
    d.kind === stop.kind &&
    d.at.reference === stop.at.reference &&
    d.at.candidate === stop.at.candidate
  );
}

/**
 * Whether an `ends` stop on one engine came before that engine's runaway,
 * so the comparison had already ended when the run stopped settling (Jason,
 * 2026-11-02: "Discard after the stop"). The runaway starts at
 * `pastReferenceAt` (from `runBudgeted`): the point the engine had made more
 * timer callbacks than the reference made in its whole settled run, not
 * the later point the budget ran out. Up to there the engine has done no
 * more timer work than a settling run needs; from there on it is doing work
 * the reference never did, so a record there may be the loop's own (an
 * extra hook record a loop repeats can match an `ends` entry) and cannot be
 * the stop that ended the comparison first. A stop with a record in the
 * engine's trace (extra or changed) came first when that record's index is
 * strictly below `pastReferenceAt`. A stop that is the reference's alone
 * (missing) came first when its segment (step, then setup, sync or async
 * phase) ends before the one the runaway started in, or when it counts at
 * the engine's index of the last paired record before it (its shared match
 * point, `Difference.shared`) and that index is strictly below
 * `pastReferenceAt` (Jason, 2026-11-17: "Approve the wider wording
 * (Recommended)", on 24301:all#175: "a missing-record stop counts at the
 * 2.0 index of the last paired record before it"). A missing stop whose
 * last paired record is at or past that point (the engine may simply not
 * have reached it yet) is still a hang, and so is one with no paired record
 * before it (the start of both traces, index -1).
 */
export function stopsBefore(
  stop: Difference,
  trace: TraceEntry[],
  pastReferenceAt: number | undefined,
): boolean {
  if (pastReferenceAt === undefined) {
    return false;
  }
  if (stop.at.candidate !== undefined) {
    return stop.at.candidate < pastReferenceAt;
  }
  // The wider wording (2026-11-17): the last paired record before the
  // missing one, on the engine's trace.
  if (stop.shared.candidate >= 0 && stop.shared.candidate < pastReferenceAt) {
    return true;
  }
  const where = stop.where.reference;
  if (!where) {
    return false;
  }
  // The runaway's segment, as keyTrace (diff/compare.ts) files records.
  let step = -1;
  let phase = 0;
  for (const entry of trace.slice(0, pastReferenceAt)) {
    if (entry.k === "step") {
      step = entry.i;
      phase = 1;
    } else if (entry.k === "async") {
      phase = 2;
    }
  }

  return where[0] < step || (where[0] === step && where[1] < phase);
}

/** A derivation record's id: a compute, an invalidation or a notify. */
function derivationIdOf(e: Json | undefined): string | undefined {
  const r = e as Record<string, Json> | null | undefined;
  if (r === null || typeof r !== "object") {
    return undefined;
  }
  const id =
    r.k === "hook" &&
    (r.hook === "onDerivationCompute" || r.hook === "onDerivationInvalidate")
      ? (r.args as Json[] | undefined)?.[0]
      : r.k === "observe" &&
          (r.event as Record<string, Json> | null)?.type ===
            "derivation.compute"
        ? (r.event as Record<string, Json>).id
        : r.k === "notify"
          ? r.id
          : undefined;

  return typeof id === "string" && LIKE.snapshotDerivation?.(id) === true
    ? id
    : undefined;
}

/**
 * Where each derivation of the reference trace became fresh (a compute) or
 * stale (a thrown value, an error from it, or its registration), in trace
 * order: what `markStale` and `markStaleLed` read.
 */
function staleTimeline(
  reference: readonly TraceEntry[],
): Map<string, [number, boolean][]> {
  const timeline = new Map<string, [number, boolean][]>();
  for (const [i, e] of reference.entries()) {
    const ok =
      e.k === "hook" && e.hook === "onDerivationCompute"
        ? (e.args[0] as string)
        : undefined;
    const threw =
      e.k === "notify" &&
      e.value !== null &&
      typeof e.value === "object" &&
      "$throws" in (e.value as object)
        ? e.id
        : e.k === "hook" &&
            e.hook === "onError" &&
            (e.args[0] as { $error?: { source?: Json } })?.$error?.source ===
              "derivation"
          ? ((e.args[0] as { $error: { sourceId?: Json } }).$error.sourceId as
              | string
              | undefined)
          : undefined;
    // A compute counts at its observation, the record after its hook
    // when there is one: the hook and the observation are one compute,
    // so a missing observation is judged before both (PR seed 5).
    const next = reference[i + 1];
    const at =
      ok !== undefined &&
      next?.k === "observe" &&
      (next.event as { type?: unknown; id?: unknown } | null)?.type ===
        "derivation.compute" &&
      (next.event as { id?: unknown }).id === ok
        ? i + 1
        : i;
    // A derivation registered (again, after an unregister: deep seed 2,
    // L12 gate run 5) is a new one: it has not computed since, so from
    // its onDefinitionRegister it reads as never computed.
    const registered =
      e.k === "hook" &&
      e.hook === "onDefinitionRegister" &&
      e.args[0] === "derivation" &&
      typeof e.args[1] === "string"
        ? e.args[1]
        : undefined;
    for (const [who, fresh, where] of [
      [ok, true, at],
      [threw, false, i],
      [registered, false, i],
    ] as const) {
      if (typeof who === "string") {
        const list = timeline.get(who) ?? [];
        list.push([where, fresh]);
        timeline.set(who, list);
      }
    }
  }

  return timeline;
}

/** Whether `id` is fresh on the reference just before index `before`. */
function freshBefore(
  timeline: Map<string, [number, boolean][]>,
  id: string,
  before: number,
): boolean {
  let fresh = false;
  for (const [i, f] of timeline.get(id) ?? []) {
    if (i >= before) {
      break;
    }
    fresh = f;
  }

  return fresh;
}

/**
 * Mark `Difference.stale` (L12 gate run 4, row (bx)'s re-tracked
 * derivation): a difference of a derivation's record whose derivation, on
 * the reference just before it (a missing or moved record: before its own
 * index; an extra: through the last paired record before it), had never
 * computed or last threw (a `notify` of a thrown value, or an `onError`
 * from that derivation), or was registered and has not computed since (its
 * `onDefinitionRegister`). Returns `differences`, marked in place.
 */
export function markStale(
  differences: Difference[],
  reference: TraceEntry[],
): Difference[] {
  let timeline: Map<string, [number, boolean][]> | undefined;
  for (const d of differences) {
    const id = derivationIdOf(d.op === "extra" ? d.candidate : d.reference);
    if (id === undefined) {
      continue;
    }
    timeline ??= staleTimeline(reference);
    const before =
      d.op === "extra" ? d.shared.reference + 1 : (d.at.reference as number);
    if (!freshBefore(timeline, id, before)) {
      d.stale = true;
    }
  }

  return differences;
}

/**
 * Mark `Difference.staleLed` (the L13 gate's finish, row (bx)'s knock-on;
 * deep seed 1, test 1,302): a watch that includes facts makes the engine
 * read its snapshot again on a write of them, which computes, and so
 * tracks again, a derivation that on 1.35 is stale (its last compute threw
 * or it never computed). The next write of that derivation's facts then
 * invalidates it on the engine and not on 1.35, and where the same batch
 * also invalidates a derivation live on both, the engine's run of
 * onDerivationInvalidate records opens with the stale one. The comparison
 * pairs 1.35's record with the first of the engine's run. Marked, both or
 * neither:
 *
 * 1. the `changed` difference at `args[0]` of an onDerivationInvalidate
 *    pair whose engine id is a snapshot derivation stale on 1.35 just
 *    before 1.35's record, and whose 1.35 id is one fresh there;
 * 2. the `extra` difference of the engine's own invalidation of that 1.35
 *    id, the first after the pair in the same run: nothing but
 *    onDerivationInvalidate records lies between them on the engine, and
 *    it is in the same step.
 *
 * So a pair with a derivation that is not stale on 1.35, a pair with no
 * later invalidation of 1.35's derivation (the engine did not invalidate
 * it), an extra of another id, and an extra with no such pair are never
 * marked. Returns `differences`, marked in place. Self-tests:
 * diff/self/l13-gate-run5.test.ts.
 */
export function markStaleLed(
  differences: Difference[],
  reference: readonly TraceEntry[],
  candidate: readonly TraceEntry[],
): Difference[] {
  let timeline: Map<string, [number, boolean][]> | undefined;
  const invalidated = (e: TraceEntry | undefined) =>
    e !== undefined && e.k === "hook" && e.hook === "onDerivationInvalidate"
      ? derivationIdOf(e as unknown as Json)
      : undefined;
  const isInvalidate = (e: TraceEntry | undefined) =>
    e !== undefined && e.k === "hook" && e.hook === "onDerivationInvalidate";
  for (const d of differences) {
    const atRef = d.at.reference;
    const atCand = d.at.candidate;
    if (
      d.op !== "changed" ||
      d.stream !== "hook" ||
      d.kind !== "onDerivationInvalidate" ||
      d.path !== "args[0]" ||
      atRef === undefined ||
      atCand === undefined
    ) {
      continue;
    }
    const live = invalidated(reference[atRef]);
    const led = invalidated(candidate[atCand]);
    if (live === undefined || led === undefined || live === led) {
      continue;
    }
    timeline ??= staleTimeline(reference);
    if (
      freshBefore(timeline, led, atRef) ||
      !freshBefore(timeline, live, atRef)
    ) {
      continue;
    }
    let tail: number | undefined;
    for (let i = atCand + 1; isInvalidate(candidate[i]); i++) {
      if (invalidated(candidate[i]) === live) {
        tail = i;
        break;
      }
    }
    const extra =
      tail === undefined
        ? undefined
        : differences.find(
            (x) =>
              x.op === "extra" &&
              x.engine === d.engine &&
              x.stream === "hook" &&
              x.kind === "onDerivationInvalidate" &&
              x.step === d.step &&
              x.at.candidate === tail,
          );
    if (extra !== undefined) {
      d.staleLed = true;
      extra.staleLed = true;
    }
  }

  return differences;
}

/**
 * Each requirement's lifecycle hooks in `trace`, in order, by id: where it
 * was created or canceled (not met) and where it was reported met.
 */
function metTimeline(trace: TraceEntry[]): Map<string, [number, boolean][]> {
  const out = new Map<string, [number, boolean][]>();
  for (const [i, e] of trace.entries()) {
    if (
      e.k !== "hook" ||
      (e.hook !== "onRequirementCreated" &&
        e.hook !== "onRequirementMet" &&
        e.hook !== "onRequirementCanceled")
    ) {
      continue;
    }
    const id = (e.args[0] as { id?: unknown } | null)?.id;
    if (typeof id === "string") {
      const list = out.get(id) ?? [];
      list.push([i, e.hook === "onRequirementMet"]);
      out.set(id, list);
    }
  }

  return out;
}

/**
 * Mark `Difference.afterMet` (L12 gate run 5, row t's third path for a
 * batch run): a cancel record the engine lacks (op `missing`) whose
 * requirement both engines had reported met, with no later create or cancel
 * of it, just before the record: on the reference before the record's own
 * index (an observe record's own onRequirementCanceled hook, the record
 * right before it, is the same cancel and does not count), on the engine
 * through the last paired record before it. A `changed` pair in the
 * mispaired form is marked by the same rule, read on 1.35's whole record
 * (`extraCancelRecord`, the shared rule). Returns `differences`, marked in
 * place.
 */
export function markAfterMet(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): Difference[] {
  let timelines:
    | [Map<string, [number, boolean][]>, Map<string, [number, boolean][]>]
    | undefined;
  const metBefore = (list: [number, boolean][] | undefined, before: number) => {
    let met = false;
    for (const [i, m] of list ?? []) {
      if (i >= before) {
        break;
      }
      met = m;
    }

    return met;
  };
  const form = mispairedFormOnce(differences, reference, candidate);
  for (const d of differences) {
    const id = canceledIdOf(extraCancelRecord(d, form));
    const at = d.at.reference;
    if (id === undefined || at === undefined) {
      continue;
    }
    timelines ??= [metTimeline(reference), metTimeline(candidate)];
    const own = reference[at - 1];
    const sameCancel =
      d.stream === "observe" &&
      own?.k === "hook" &&
      own.hook === "onRequirementCanceled" &&
      (own.args[0] as { id?: unknown } | null)?.id === id;
    if (
      metBefore(timelines[0].get(id), sameCancel ? at - 1 : at) &&
      metBefore(timelines[1].get(id), d.shared.candidate + 1)
    ) {
      d.afterMet = true;
    }
  }

  return differences;
}

/** A cancel's three records, in the order 1.35 makes them (`markAfterError`). */
const CANCEL_ORDER = [
  "onResolverCancel",
  "onRequirementCanceled",
  "requirement.canceled",
];

/** A record's kind as a difference names it: its hook, or its event's type. */
function kindOf(e: TraceEntry | undefined): string | undefined {
  if (e?.k === "hook") {
    return e.hook;
  }
  const type =
    e?.k === "observe"
      ? (e.event as { type?: unknown } | null)?.type
      : undefined;

  return typeof type === "string" ? type : undefined;
}

/**
 * Each requirement's lifecycle hooks in `trace`, in order, by id: every
 * onRequirement* hook (the requirement is its first argument) and every
 * onResolver* hook (its second), each with the resolver an onResolverError
 * names, or null for any other hook.
 */
function runTimeline(
  trace: TraceEntry[],
): Map<string, [number, string | null][]> {
  const out = new Map<string, [number, string | null][]>();
  for (const [i, e] of trace.entries()) {
    if (e.k !== "hook") {
      continue;
    }
    const requirement = e.hook.startsWith("onRequirement")
      ? e.args[0]
      : e.hook.startsWith("onResolver")
        ? e.args[1]
        : undefined;
    const id = (requirement as { id?: unknown } | null | undefined)?.id;
    if (typeof id === "string") {
      const resolver = e.hook === "onResolverError" ? e.args[0] : null;
      const list = out.get(id) ?? [];
      list.push([i, typeof resolver === "string" ? resolver : null]);
      out.set(id, list);
    }
  }

  return out;
}

/**
 * Where the cancel that the record at `at` (of `kind`, for requirement
 * `id`) belongs to starts on the reference: the cancel's own earlier
 * records, right before this one in 1.35's order (`CANCEL_ORDER`), are the
 * same cancel; only the logging plugin's lines, a per-engine projection,
 * may sit between them.
 */
function cancelStart(
  reference: TraceEntry[],
  at: number,
  kind: string,
  id: string,
): number {
  let before = at;
  for (let rank = CANCEL_ORDER.indexOf(kind) - 1; rank >= 0; rank--) {
    let i = before - 1;
    while (i >= 0 && isLogLine(reference[i] as TraceEntry)) {
      i--;
    }
    const own = reference[i];
    if (
      kindOf(own) !== CANCEL_ORDER[rank] ||
      canceledIdOf(own as unknown as Json) !== id
    ) {
      break;
    }
    before = i;
  }

  return before;
}

/**
 * Mark `Difference.afterError` (L12 gate run 5, row t's error shape for a
 * batch run): a cancel record the engine lacks (op `missing`) whose
 * requirement's last lifecycle hook, on both engines, is its
 * onResolverError from the same resolver, with no later create, start,
 * completion, met or cancel of it, just before the record: on the
 * reference before the cancel's first record (the cancel's own earlier
 * records, right before this one in 1.35's order, are the same cancel and
 * do not count; only the logging plugin's lines, a per-engine projection,
 * may sit between them: PR seed 17's third shrink), on the engine through
 * the last paired record before it.
 * An onResolverCancel must also name that resolver. A `changed` pair in
 * the mispaired form is marked by the same rule, read on 1.35's whole
 * record (`extraCancelRecord`, the shared rule). Returns `differences`,
 * marked in place.
 */
export function markAfterError(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): Difference[] {
  let timelines:
    | [
        Map<string, [number, string | null][]>,
        Map<string, [number, string | null][]>,
      ]
    | undefined;
  const erroredBefore = (
    list: [number, string | null][] | undefined,
    before: number,
  ) => {
    let resolver: string | null = null;
    for (const [i, r] of list ?? []) {
      if (i >= before) {
        break;
      }
      resolver = r;
    }

    return resolver;
  };
  const form = mispairedFormOnce(differences, reference, candidate);
  for (const d of differences) {
    const own = extraCancelRecord(d, form);
    const id = canceledIdOf(own);
    const at = d.at.reference;
    if (id === undefined || at === undefined) {
      continue;
    }
    const before = cancelStart(reference, at, d.kind, id);
    timelines ??= [runTimeline(reference), runTimeline(candidate)];
    const resolver = erroredBefore(timelines[0].get(id), before);
    const named =
      d.kind === "onResolverCancel"
        ? (own as { args?: Json[] } | undefined)?.args?.[0]
        : resolver;
    if (
      resolver !== null &&
      named === resolver &&
      erroredBefore(timelines[1].get(id), d.shared.candidate + 1) === resolver
    ) {
      d.afterError = true;
    }
  }

  return differences;
}

/**
 * How a requirement's run ends before its cancel, as lifecycle hooks in
 * order (`markAfterCancel`): finished (its run's completion, then its met)
 * or failed (its run's error; the last one, when it failed more than once).
 */
const RUN_OUTCOMES = [
  ["onResolverComplete", "onRequirementMet"],
  ["onResolverError"],
];

/** One cancel's lifecycle hooks, in order (`markAfterCancel`). */
const CANCEL_HOOKS = ["onResolverCancel", "onRequirementCanceled"];

/**
 * One lifecycle hook of a requirement: its index, name, the resolver it
 * names and its segment (`segmentRank`).
 */
type LifecycleHook = [number, string, string | null, number];

/**
 * A step and phase as one number, a later segment's higher. Every step and
 * async marker is in both traces, and the alignment pairs records only
 * inside one step and phase (`keyOf`, diff/compare.ts), so a segment is the
 * same stretch of the case on both engines, however the pairings inside it
 * fall.
 */
const segmentRank = (step: number, phase: "setup" | "sync" | "async") =>
  step * 3 + (phase === "setup" ? 0 : phase === "sync" ? 1 : 2);

/**
 * Each requirement's lifecycle hooks in `trace`, in order, by id: every
 * onRequirement* hook (the requirement is its first argument) and every
 * onResolver* hook (its second), each with its name, the resolver it
 * names (an onResolver* hook's first argument, an onRequirementMet's
 * second), or null, and the segment it is in (as `keyTrace` files records).
 */
function lifecycleOf(trace: TraceEntry[]): Map<string, LifecycleHook[]> {
  const out = new Map<string, LifecycleHook[]>();
  let step = -1;
  let phase: "setup" | "sync" | "async" = "setup";
  for (const [i, e] of trace.entries()) {
    if (e.k === "step") {
      step = e.i;
      phase = "sync";
      continue;
    }
    if (e.k === "async") {
      phase = "async";
      continue;
    }
    if (e.k !== "hook") {
      continue;
    }
    const ofResolver = e.hook.startsWith("onResolver");
    const requirement = e.hook.startsWith("onRequirement")
      ? e.args[0]
      : ofResolver
        ? e.args[1]
        : undefined;
    const id = (requirement as { id?: unknown } | null | undefined)?.id;
    if (typeof id === "string") {
      const resolver = ofResolver
        ? e.args[0]
        : e.hook === "onRequirementMet"
          ? e.args[1]
          : null;
      const list = out.get(id) ?? [];
      list.push([
        i,
        e.hook,
        typeof resolver === "string" ? resolver : null,
        segmentRank(step, phase),
      ]);
      out.set(id, list);
    }
  }

  return out;
}

/**
 * How many cancel records of each kind each requirement has in each step
 * and phase of `trace`, by `<segment>|<kind>|<id>` (`markAfterCancel`, the
 * mispaired form; segments as `lifecycleOf` files them).
 */
function cancelCounts(trace: TraceEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  let step = -1;
  let phase: "setup" | "sync" | "async" = "setup";
  for (const e of trace) {
    if (e.k === "step") {
      step = e.i;
      phase = "sync";
      continue;
    }
    if (e.k === "async") {
      phase = "async";
      continue;
    }
    const kind = kindOf(e);
    const id = canceledIdOf(e as unknown as Json);
    if (kind !== undefined && id !== undefined) {
      const key = `${segmentRank(step, phase)}|${kind}|${id}`;
      out.set(key, (out.get(key) ?? 0) + 1);
    }
  }

  return out;
}

/** Each trace's `cancelCounts`, counted once (`cancelOfCountedOther`). */
const CANCEL_COUNTS = new WeakMap<TraceEntry[], Map<string, number>>();

/**
 * Row t's shared mispairing rule, the engine's side by kind, id and count
 * (L12 gate run 5; the owner's 2026-11-24 answer for the second-cancel
 * group, applied to every row t extra cancel by his 2026-11-26 answer). The
 * alignment pairs a step and phase's cancel records by kind, never by
 * requirement id, so where a pass cancels another requirement on both
 * engines, a cancel only 1.35 makes can pair with the engine's cancel of
 * that other requirement and show as op `changed`.
 *
 * Whether `d` is such a pair by its ids and counts: both whole records are
 * cancel records (`Difference.record`, `candidateRecord`), the engine's
 * names a different requirement than 1.35's, and 1.35 also cancels that
 * other requirement, with a record of the same kind, in the pair's step
 * and phase, as many times as the engine does (`cancelCounts`). A cancel
 * the engine makes of a requirement 1.35 never cancels, or cancels more or
 * less often, is not one. This is necessary, not sufficient: the engine's
 * record itself is judged by `mispairedForm`.
 */
function cancelOfCountedOther(
  d: Difference,
  reference: TraceEntry[],
  candidate: TraceEntry[],
): boolean {
  if (d.op !== "changed") {
    return false;
  }
  const id = canceledIdOf(d.record);
  const other = canceledIdOf(d.candidateRecord);
  if (id === undefined || other === undefined || other === id) {
    return false;
  }
  const counted = (trace: TraceEntry[]) => {
    const have = CANCEL_COUNTS.get(trace) ?? cancelCounts(trace);
    CANCEL_COUNTS.set(trace, have);

    return have;
  };
  const key = `${segmentRank(d.step, d.phase)}|${d.kind}|${other}`;
  const also = counted(reference).get(key) ?? 0;

  return also > 0 && also === (counted(candidate).get(key) ?? 0);
}

/**
 * Whether two records, each as the comparison compares it (`project`ed:
 * `Difference.reference`, `record`, `candidateRecord`), would show no
 * difference if the alignment had paired them (`diffJson`, the paired
 * records' own test).
 */
export function sameAsCompared(
  a: Json | undefined,
  b: Json | undefined,
): boolean {
  if (a === undefined || b === undefined) {
    return false;
  }
  const fields: Array<{ path: string }> = [];
  diffJson(a, b, "", fields);

  return fields.length === 0;
}

/**
 * Row t's shared mispairing rule, the whole form (the review of the L12
 * gate PR, 2026-11-27): each `changed` difference of `differences` (one
 * engine's) that is in the mispaired form, with 1.35's unpaired record it
 * stands for.
 *
 * A pair is in the form only when (1) it passes `cancelOfCountedOther`,
 * and (2) the engine's record equals 1.35's own record of that other
 * requirement that the comparison left unpaired (op `missing`) in the same
 * stream, kind, step and phase, under the comparison's own normalisation
 * (`sameAsCompared`): had the alignment paired the engine's record with
 * that record instead, it would have shown no difference. The owner's rule
 * is that the engine's cancel is "of another request that 1.35 also cancels
 * in the same step"; a cancel of the same id that names another resolver,
 * constraint or requirement body is not that cancel, and stays a
 * difference. Before this, ids and counts alone decided, and the pair's
 * entries excused every field of the engine's record unread.
 *
 * Each unpaired record stands for one pair only (a pair is one record of
 * each trace, `Difference.at`; it can show as several `changed`
 * differences, one a field), so two pairs never share one unpaired record.
 * Whether 1.35's record of the pair is an approved extra cancel is not
 * decided here: each row t entry's own conditions decide that
 * (`markAfterMet`, `markAfterError`, `markAfterCancel`,
 * `Divergence.extraCancelOf`).
 */
export function mispairedForm(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): Map<Difference, Difference> {
  const form = new Map<Difference, Difference>();
  const pairs = new Map<string, Difference | null>();
  const taken = new Set<Difference>();
  for (const d of differences) {
    if (!cancelOfCountedOther(d, reference, candidate)) {
      continue;
    }
    const pair = `${d.engine}|${d.stream}|${d.at.reference}|${d.at.candidate}`;
    let own = pairs.get(pair);
    if (own === undefined) {
      const other = canceledIdOf(d.candidateRecord);
      own =
        differences.find(
          (m) =>
            m.op === "missing" &&
            !taken.has(m) &&
            m.engine === d.engine &&
            m.stream === d.stream &&
            m.kind === d.kind &&
            m.step === d.step &&
            m.phase === d.phase &&
            canceledIdOf(m.reference) === other &&
            sameAsCompared(m.reference, d.candidateRecord),
        ) ?? null;
      pairs.set(pair, own);
      if (own !== null) {
        taken.add(own);
      }
    }
    if (own !== null) {
      form.set(d, own);
    }
  }

  return form;
}

/** `mispairedForm` of one marker's call, found once and only if asked. */
function mispairedFormOnce(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): () => Map<Difference, Difference> {
  let form: Map<Difference, Difference> | undefined;

  return () => {
    form ??= mispairedForm(differences, reference, candidate);

    return form;
  };
}

/**
 * 1.35's cancel record a row t marker reads on `d`: the difference's own
 * (op `missing`), or 1.35's half of a pair in the mispaired form
 * (`mispairedForm`); undefined for any other difference.
 */
function extraCancelRecord(
  d: Difference,
  form: () => Map<Difference, Difference>,
): Json | undefined {
  return d.op === "missing"
    ? d.reference
    : d.op === "changed" && form().has(d)
      ? d.record
      : undefined;
}

/**
 * Mark `Difference.mispaired` (row t's shared mispairing rule): every
 * `changed` pair in the mispaired form (`mispairedForm`), and the cancel
 * record of the other requirement that 1.35 made in the same step and
 * phase and the comparison left unpaired (op `missing`, the same kind)
 * which the engine's record of the pair equals: the pair took the engine's
 * cancel that record would have paired with, with no difference. A missing
 * cancel with no such pair for its requirement, or one the pair's engine
 * record differs from, is never marked. Returns `differences` (one
 * engine's), marked in place.
 */
export function markMispaired(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): Difference[] {
  for (const [d, own] of mispairedForm(differences, reference, candidate)) {
    d.mispaired = true;
    own.mispaired = true;
  }

  return differences;
}

/** The hooks an error is reported to plugins by (row (cg), `markReportedTwice`). */
const REPORT_HOOKS = ["onError", "onErrorRecovery"];

/** `v` as text with every object's keys in order: equal records, equal text. */
function canonical(v: Json | undefined): string {
  return JSON.stringify(v, (_key, value) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value as Record<string, Json>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : value,
  );
}

/**
 * How many times each error report (`REPORT_HOOKS`) is in each step and
 * phase of `trace`, by `<segment>|<the record's text>` (`canonical`;
 * segments as `lifecycleOf` files them).
 */
function reportCounts(trace: TraceEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  let step = -1;
  let phase: "setup" | "sync" | "async" = "setup";
  for (const e of trace) {
    if (e.k === "step") {
      step = e.i;
      phase = "sync";
      continue;
    }
    if (e.k === "async") {
      phase = "async";
      continue;
    }
    if (e.k === "hook" && REPORT_HOOKS.includes(e.hook)) {
      const key = `${segmentRank(step, phase)}|${canonical(e as unknown as Json)}`;
      out.set(key, (out.get(key) ?? 0) + 1);
    }
  }

  return out;
}

/** Each trace's `reportCounts`, counted once (`reportedTwiceForm`). */
const REPORT_COUNTS = new WeakMap<TraceEntry[], Map<string, number>>();

/**
 * Row (cg) (the L13 gate's run 2; the owner's "Approve 2.0's: report once
 * (Recommended)", 2026-11-28): when a batched resolver that returns
 * per-item results fails under the "throw" strategy, 1.35 reports the same
 * error to plugins twice (onError and onErrorRecovery, two times each) and
 * 2.0 once. Each difference of `differences` (one engine's) that is in
 * that form, with, for a pair, 1.35's unpaired record the pair stands for
 * (null for the direct form).
 *
 * The direct form: an error report the engine lacks (op `missing`) that is
 * a dropped repeat (`Difference.repeat`) and that 1.35 made, in its step
 * and phase, exactly twice as often as the engine (`reportCounts`): each
 * failure reported twice, never a third time, never a report the engine
 * lacks outright.
 *
 * The pairing form: the alignment pairs a step and phase's reports by
 * kind, in order, so where another error follows on both engines, 1.35's
 * second report pairs with the engine's report of that next error and
 * shows as op `changed`, and 1.35's own report of the next error is left
 * unpaired. A pair is in the form only when (1) 1.35's record of it is
 * such a doubled report (made twice as often as the engine made it, the
 * engine at least once), (2) the engine's record is another record, and
 * (3) the engine's record equals 1.35's own record that the comparison
 * left unpaired (op `missing`) in the same stream, kind, step and phase,
 * under the comparison's own normalisation (`sameAsCompared`), as
 * `mispairedForm` asks of a cancel: had the alignment paired the engine's
 * record with that record instead, it would have shown no difference. A
 * kind and a count alone never decide. Each unpaired record stands for
 * one pair only.
 *
 * Whether the doubled report is a batch run's, under "throw", is not
 * decided here: the entry's triggers and bound decide that.
 */
export function reportedTwiceForm(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): Map<Difference, Difference | null> {
  const form = new Map<Difference, Difference | null>();
  if (
    !differences.some(
      (d) => d.stream === "hook" && REPORT_HOOKS.includes(d.kind),
    )
  ) {
    return form;
  }
  const counted = (trace: TraceEntry[]) => {
    const have = REPORT_COUNTS.get(trace) ?? reportCounts(trace);
    REPORT_COUNTS.set(trace, have);

    return have;
  };
  const doubled = (d: Difference, record: Json | undefined) => {
    if (record === undefined) {
      return false;
    }
    const key = `${segmentRank(d.step, d.phase)}|${canonical(record)}`;
    const theirs = counted(candidate).get(key) ?? 0;

    return theirs >= 1 && (counted(reference).get(key) ?? 0) === 2 * theirs;
  };
  const pairs = new Map<string, Difference | null>();
  const taken = new Set<Difference>();
  for (const d of differences) {
    if (d.stream !== "hook" || !REPORT_HOOKS.includes(d.kind)) {
      continue;
    }
    if (d.op === "missing") {
      if (d.repeat === true && doubled(d, d.reference)) {
        form.set(d, null);
      }
      continue;
    }
    if (
      d.op !== "changed" ||
      !doubled(d, d.record) ||
      sameAsCompared(d.record, d.candidateRecord)
    ) {
      continue;
    }
    const pair = `${d.engine}|${d.at.reference}|${d.at.candidate}`;
    let own = pairs.get(pair);
    if (own === undefined) {
      own =
        differences.find(
          (m) =>
            m.op === "missing" &&
            !taken.has(m) &&
            m.engine === d.engine &&
            m.stream === d.stream &&
            m.kind === d.kind &&
            m.step === d.step &&
            m.phase === d.phase &&
            sameAsCompared(m.reference, d.candidateRecord),
        ) ?? null;
      pairs.set(pair, own);
      if (own !== null) {
        taken.add(own);
      }
    }
    if (own !== null) {
      form.set(d, own);
    }
  }

  return form;
}

/**
 * Mark `Difference.reportedTwice` (row (cg)) on every difference in the
 * form (`reportedTwiceForm`): the report 1.35 made again, and a pair that
 * took the engine's next report. 1.35's own record a pair left unpaired is
 * not marked: no row (cg) entry covers it. Returns `differences` (one
 * engine's), marked in place.
 */
export function markReportedTwice(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): Difference[] {
  for (const d of reportedTwiceForm(differences, reference, candidate).keys()) {
    d.reportedTwice = true;
  }

  return differences;
}

/**
 * Mark `Difference.afterCancel` (L12 gate run 5, the further cancels 1.35
 * reports for a batch run whose outcome and one cancel both engines
 * reported; PR seed 17's fourth, fifth and sixth cases): a cancel record
 * the engine lacks (op `missing`) whose requirement's run ended, on both
 * engines, with the same outcome (`RUN_OUTCOMES`: its completion and its
 * met, or its error) and was then canceled (`CANCEL_HOOKS`), with no
 * create, start or other lifecycle hook of it in between.
 *
 * Each engine's side is read from its own record order, never from the
 * pairing: the alignment pairs each stream on its own, so 2.0's one cancel
 * can pair with 1.35's second cancel in the hook stream and with its first
 * in the observe stream (PR seed 17's sixth case, `pr17f`: the trace option
 * on, where a report only 2.0 makes, row (bi), shifts the hook pairing),
 * and then no point between the two engines' cancels is shared.
 * - On the reference, the requirement's hooks before this cancel's first
 *   record (`cancelStart`) end with the outcome and one or more cancels, so
 *   each further cancel of 1.35's is marked.
 * - On the engine, the same outcome is found by its own count: the
 *   outcome's last hook is the requirement's n-th hook of that name in its
 *   step and phase on the reference, so it is the n-th on the engine. The
 *   engine's hooks through that hook and the requirement's cancels right
 *   after it, up to the end of the difference's step and phase, must end
 *   with the outcome and exactly one cancel.
 * The outcome must be the same on both engines, and every outcome hook and
 * onResolverCancel, the difference's own too, must name the same resolver.
 *
 * The mispaired form (PR seed 17's seventh case, `pr17g`; the owner's
 * 2026-11-24 answer): where the same pass also cancels another requirement
 * on both engines, the alignment pairs 1.35's further cancel with the
 * engine's cancel of that other requirement, so it shows as op `changed`.
 * Such a pair is marked too, by the same rule read on 1.35's whole record
 * (`Difference.record`), and only where the engine's record
 * (`Difference.candidateRecord`) is a cancel of a different requirement
 * that 1.35 also cancels, with a record of the same kind, in the pair's
 * step and phase, as many times as the engine does (`cancelCounts`): a
 * cancel the engine makes of a requirement 1.35 never cancels, or more
 * often than 1.35, stays unmarked. 1.35's own cancel of the other
 * requirement, left unpaired, is never marked. That test of the engine's
 * record is the shared rule's (`mispairedForm`), which `markAfterMet` and
 * `markAfterError` apply as well (the owner's 2026-11-26 answer); by that
 * rule the engine's record must also equal 1.35's own unpaired record of
 * the other requirement (the gate PR's review, 2026-11-27).
 * Returns `differences`, marked in place.
 */
export function markAfterCancel(
  differences: Difference[],
  reference: TraceEntry[],
  candidate: TraceEntry[],
): Difference[] {
  let timelines:
    | [Map<string, LifecycleHook[]>, Map<string, LifecycleHook[]>]
    | undefined;
  /**
   * How a run that ended and was then canceled ends, as the first `count`
   * hooks of `all` end, `again` allowing more than one cancel: its outcome
   * and resolver (`key`, "<outcome's rank>:<resolver>") and how many hooks
   * come before the first cancel (`end`); null for any other ending.
   */
  const canceledAfterOutcome = (
    all: LifecycleHook[],
    count: number,
    again: boolean,
  ) => {
    let n = count;
    const endsWith = (hooks: string[]) =>
      n >= hooks.length &&
      hooks.every((hook, rank) => all[n - hooks.length + rank]?.[1] === hook);
    const resolvers: (string | null)[] = [];
    let cancels = 0;
    while (endsWith(CANCEL_HOOKS)) {
      n -= CANCEL_HOOKS.length;
      resolvers.push((all[n] as LifecycleHook)[2]);
      cancels++;
    }
    const outcome = RUN_OUTCOMES.findIndex(endsWith);
    if (cancels === 0 || (cancels > 1 && !again) || outcome === -1) {
      return null;
    }
    for (const [, , named] of all.slice(
      n - (RUN_OUTCOMES[outcome] as string[]).length,
      n,
    )) {
      resolvers.push(named);
    }
    const resolver = resolvers[0] ?? null;

    return resolver !== null && resolvers.every((r) => r === resolver)
      ? { key: `${outcome}:${resolver}`, end: n }
      : null;
  };
  const form = mispairedFormOnce(differences, reference, candidate);
  for (const d of differences) {
    // 1.35's cancel record: the difference's own, or 1.35's half of a pair
    // in the mispaired form (the engine's half is a cancel of another
    // requirement, which 1.35 cancels as often in this step and phase, and
    // equals 1.35's own unpaired record of it).
    const own = extraCancelRecord(d, form);
    const id = canceledIdOf(own);
    const at = d.at.reference;
    if (id === undefined || at === undefined) {
      continue;
    }
    timelines ??= [lifecycleOf(reference), lifecycleOf(candidate)];
    const mine = timelines[0].get(id) ?? [];
    const theirs = timelines[1].get(id) ?? [];
    const before = cancelStart(reference, at, d.kind, id);
    let count = 0;
    while (count < mine.length && (mine[count] as LifecycleHook)[0] < before) {
      count++;
    }
    const ended = canceledAfterOutcome(mine, count, true);
    const named =
      d.kind === "onResolverCancel"
        ? (own as { args?: Json[] } | undefined)?.args?.[0]
        : undefined;
    if (
      ended === null ||
      (d.kind === "onResolverCancel" &&
        !(typeof named === "string" && ended.key.endsWith(`:${named}`)))
    ) {
      continue;
    }
    // The same outcome in the engine's own order: the requirement's n-th
    // hook of that name in that step and phase, as on the reference.
    const [, hook, , ran] = mine[ended.end - 1] as LifecycleHook;
    const same = (h: LifecycleHook) => h[1] === hook && h[3] === ran;
    let left = mine.slice(0, ended.end).filter(same).length;
    let place = 0;
    while (place < theirs.length && left > 0) {
      if (same(theirs[place] as LifecycleHook)) {
        left--;
      }
      place++;
    }
    if (left > 0) {
      continue;
    }
    // Then the engine's cancels of it right after, in its own order, up to
    // the end of the difference's step and phase.
    const segment = segmentRank(d.step, d.phase);
    while (
      place < theirs.length &&
      CANCEL_HOOKS.includes((theirs[place] as LifecycleHook)[1]) &&
      (theirs[place] as LifecycleHook)[3] <= segment
    ) {
      place++;
    }
    if (canceledAfterOutcome(theirs, place, false)?.key === ended.key) {
      d.afterCancel = true;
    }
  }

  return differences;
}

/** One step of a trace: its number, its op (`stepOps`) and its records' span. */
interface StepSpan {
  i: number;
  op: string | undefined;
  from: number;
  to: number;
}

/** A closed changeset, by the snapshot ids at its `begin` and its `end`, and where its `begin` step starts. */
interface ClosedChangeset {
  start: number;
  end: number;
  beganAt: number;
}

/** What `markAcrossChangeset` reads of one trace, found once. */
interface HistoryView {
  spans: StepSpan[];
  changesets: ClosedChangeset[];
}

/** The snapshot ids and index of a step's first history record (the fuzz's history listener) from `from` on. */
function historyAt(
  trace: readonly TraceEntry[],
  from: number,
  to: number,
): { ids: number[]; index: number } | undefined {
  for (let i = from; i < to; i++) {
    const e = trace[i] as TraceEntry;
    const data = e.k === "external" ? e.data : undefined;
    if (Array.isArray(data) && data[0] === "history") {
      const h = data[1] as { ids?: Json; index?: Json } | null;
      if (
        h !== null &&
        typeof h === "object" &&
        Array.isArray(h.ids) &&
        h.ids.every((x) => typeof x === "number") &&
        typeof h.index === "number"
      ) {
        return { ids: h.ids as number[], index: h.index };
      }

      return undefined;
    }
  }

  return undefined;
}

function historyView(trace: readonly TraceEntry[]): HistoryView {
  const ops = stepOps(trace as TraceEntry[]);
  const spans: StepSpan[] = [];
  for (const [at, e] of trace.entries()) {
    if (e.k === "step") {
      const last = spans[spans.length - 1];
      if (last) {
        last.to = at;
      }
      spans.push({ i: e.i, op: ops.get(e.i), from: at, to: trace.length });
    }
  }
  const changesets: ClosedChangeset[] = [];
  let open: { start: number | undefined; beganAt: number } | undefined;
  for (const span of spans) {
    if (span.op !== "begin" && span.op !== "end") {
      continue;
    }
    const h = historyAt(trace, span.from, span.to);
    const id = h?.ids[h.index];
    if (span.op === "begin") {
      open = { start: id, beganAt: span.from };
    } else {
      if (open?.start !== undefined && id !== undefined && id > open.start) {
        changesets.push({ start: open.start, end: id, beganAt: open.beganAt });
      }
      open = undefined;
    }
  }

  return { spans, changesets };
}

/** A restore's batch: an onFactsBatch whose every change has origin "restore". */
function restoreChanges(
  e: TraceEntry | undefined,
): { key: string; type: Json; value: Json }[] | undefined {
  if (e?.k !== "hook" || e.hook !== "onFactsBatch") {
    return undefined;
  }
  const changes = e.args[0];
  if (!Array.isArray(changes) || changes.length === 0) {
    return undefined;
  }
  for (const c of changes) {
    const r = c as Record<string, Json> | null;
    if (
      r === null ||
      typeof r !== "object" ||
      typeof r.key !== "string" ||
      r.origin !== "restore"
    ) {
      return undefined;
    }
  }

  return changes as { key: string; type: Json; value: Json }[];
}

/** The facts a trace's fact records (onFactsBatch, onFactSet, onFactDelete) leave, from its start up to (not including) record `end`, as JSON text by key. */
function factsBefore(
  trace: readonly TraceEntry[],
  end: number,
): Map<string, string> {
  const facts = new Map<string, string>();
  for (let i = 0; i < end; i++) {
    const e = trace[i] as TraceEntry;
    // A write outside a batch reports onFactSet (key, value, prev) or
    // onFactDelete (key, prev), and no onFactsBatch (deep seed 24301's
    // second case, the L13 gate's run 3).
    if (e.k === "hook" && typeof e.args[0] === "string") {
      if (e.hook === "onFactSet") {
        facts.set(e.args[0], JSON.stringify(e.args[1]));
      } else if (e.hook === "onFactDelete") {
        facts.delete(e.args[0]);
      }
    }
    if (e.k !== "hook" || e.hook !== "onFactsBatch") {
      continue;
    }
    for (const c of (Array.isArray(e.args[0]) ? e.args[0] : []) as Record<
      string,
      Json
    >[]) {
      if (c === null || typeof c !== "object" || typeof c.key !== "string") {
        continue;
      }
      if (c.type === "set") {
        facts.set(c.key, JSON.stringify(c.value));
      } else {
        facts.delete(c.key);
      }
    }
  }

  return facts;
}

/**
 * The `back` of one trace that restore record `at` belongs to: the step is
 * a `back` with exactly one onHistoryNavigate and a history record after
 * it, and the ids it went from and to.
 */
function backOf(
  trace: readonly TraceEntry[],
  view: HistoryView,
  at: number,
):
  | {
      step: number;
      from: number;
      fromId: number;
      toId: number;
      to: number;
      ids: number[];
      steps: number | undefined;
    }
  | undefined {
  const span = view.spans.find((s) => s.from < at && at < s.to);
  if (span?.op !== "back") {
    return undefined;
  }
  let nav: number | undefined;
  for (let i = span.from; i < span.to; i++) {
    const e = trace[i] as TraceEntry;
    if (e.k === "hook" && e.hook === "onHistoryNavigate") {
      if (nav !== undefined) {
        return undefined;
      }
      nav = i;
    }
  }
  if (nav === undefined) {
    return undefined;
  }
  const [from, to] = (trace[nav] as { args: Json[] }).args;
  const h = historyAt(trace, nav + 1, span.to);
  if (
    h === undefined ||
    typeof from !== "number" ||
    typeof to !== "number" ||
    h.index !== to
  ) {
    return undefined;
  }
  const fromId = h.ids[from];
  const toId = h.ids[to];

  return fromId === undefined || toId === undefined
    ? undefined
    : {
        step: span.i,
        from,
        fromId,
        toId,
        to,
        ids: h.ids,
        steps: backSteps(trace[span.from]),
      };
}

/** How many steps a `back` step asks for, from its step record's label (the fuzz step as JSON); undefined when it does not say. */
function backSteps(e: TraceEntry | undefined): number | undefined {
  const step = e?.k === "step" ? (e.step as { label?: Json } | null) : null;
  if (typeof step?.label !== "string") {
    return undefined;
  }
  try {
    const parsed = JSON.parse(step.label) as { op?: Json; steps?: Json } | null;

    return parsed !== null &&
      typeof parsed === "object" &&
      parsed.op === "back" &&
      typeof parsed.steps === "number" &&
      Number.isInteger(parsed.steps)
      ? parsed.steps
      : undefined;
  } catch {
    return undefined;
  }
}

/** The facts of the last snapshot with `id` a trace took before record `end` (onSnapshot), as JSON text by key. */
function snapshotFacts(
  trace: readonly TraceEntry[],
  id: number,
  end: number,
): Map<string, string> | undefined {
  for (let i = end - 1; i >= 0; i--) {
    const e = trace[i] as TraceEntry;
    if (e.k !== "hook" || e.hook !== "onSnapshot") {
      continue;
    }
    const snapshot = e.args[0] as { id?: Json; facts?: Json } | null;
    if (snapshot === null || typeof snapshot !== "object") {
      continue;
    }
    if (snapshot.id === id) {
      const facts = snapshot.facts;

      return facts !== null &&
        facts !== undefined &&
        typeof facts === "object" &&
        !Array.isArray(facts)
        ? new Map(
            Object.entries(facts as Record<string, Json>).map(([k, v]) => [
              k,
              JSON.stringify(v),
            ]),
          )
        : undefined;
    }
  }

  return undefined;
}

/**
 * Mark `Difference.acrossChangeset` (the L13 gate's run 3, row (be); deep
 * seed 24301): a `changed` difference of a restore's onFactsBatch (every
 * change of both records has origin "restore") where
 *
 * 1. both records are in the same `back` step, each engine navigates once
 *    in it, from the same index;
 * 2. a changeset closed before it, the same on both engines by the
 *    snapshot ids at its `begin` and `end` (the fuzz's history listener
 *    records them), and the `back` crosses it: it starts at or past the
 *    changeset's end, 1.35 lands inside the changeset (past its start,
 *    before its end) and the engine lands where the step's `steps` put it
 *    with each step taken in turn and a closed changeset as one step
 *    (`landing`; review fix 1): on the changeset's start when the
 *    changeset takes the last step, before it when steps are left. An
 *    engine that stops on the start with steps left is not marked;
 * 3. the facts the engine's restore leaves equal the facts it held at the
 *    index it lands on: on the changeset's start, the facts it held when
 *    the changeset began, read from the engine's own fact records
 *    (onFactsBatch, onFactSet, onFactDelete); before the start, the
 *    snapshot it took at that index (its onSnapshot record). Every fact
 *    held there has that value again, and the restore writes no other
 *    fact. So an engine that lands on the right index with a wrong fact
 *    still fails.
 *
 * The same forms mark a `changed` onHistoryNavigate difference at `args[1]`
 * (the landing index) in that `back` step (seed 282449414's case 2056,
 * `navigatedAcross`): where the two landing snapshots hold the same facts
 * the restore batches are equal and the navigate call is the first
 * difference. It is judged at the step's restore batches, so the same
 * landing and fact checks apply; a navigate difference whose landing the
 * rule does not predict is not marked.
 *
 * A `back` with no changeset, one that does not cross it, a `forward` or a
 * `goTo` is never marked. Returns `differences`, marked in place.
 * Self-tests: diff/self/l13-gate-run3.test.ts,
 * diff/self/l13-be-navigate-first.test.ts.
 */
export function markAcrossChangeset(
  differences: Difference[],
  reference: readonly TraceEntry[],
  candidate: readonly TraceEntry[],
): Difference[] {
  let views: [HistoryView, HistoryView] | undefined;
  const judged = new Map<string, "across" | "fromEnd" | undefined>();
  for (const d of differences) {
    if (
      d.op !== "changed" ||
      d.stream !== "hook" ||
      (d.kind !== "onFactsBatch" &&
        (d.kind !== "onHistoryNavigate" || d.path !== "args[1]")) ||
      d.at.reference === undefined ||
      d.at.candidate === undefined
    ) {
      continue;
    }
    const key = `${d.kind}|${d.at.reference}|${d.at.candidate}`;
    if (!judged.has(key)) {
      views ??= [historyView(reference), historyView(candidate)];
      judged.set(
        key,
        d.kind === "onFactsBatch"
          ? acrossChangeset(
              reference,
              candidate,
              views,
              d.at.reference,
              d.at.candidate,
            )
          : navigatedAcross(
              reference,
              candidate,
              views,
              d.at.reference,
              d.at.candidate,
            ),
      );
    }
    const form = judged.get(key);
    if (form === "across") {
      d.acrossChangeset = true;
    } else if (form === "fromEnd") {
      d.fromChangesetEnd = true;
    }
  }

  return differences;
}

/**
 * `markAcrossChangeset` for a `changed` onHistoryNavigate difference at
 * `args[1]` (seed 282449414's case 2056): the landing differs, and the
 * restore's batches are equal (the two landing snapshots hold the same
 * facts), so the navigate call is the first difference. Judged as the
 * step's restore batch would be (`acrossChangeset`): read at the step's
 * restore onFactsBatch on each engine when both have one; when neither
 * has one (the restore wrote nothing), at the navigate call itself, with
 * no write to check. One engine with a restore batch and the other without
 * is not marked.
 */
function navigatedAcross(
  reference: readonly TraceEntry[],
  candidate: readonly TraceEntry[],
  views: [HistoryView, HistoryView],
  r: number,
  c: number,
): "across" | "fromEnd" | undefined {
  const navigate = (e: TraceEntry | undefined) =>
    e?.k === "hook" && e.hook === "onHistoryNavigate";
  if (!navigate(reference[r]) || !navigate(candidate[c])) {
    return undefined;
  }
  const batchOf = (
    trace: readonly TraceEntry[],
    view: HistoryView,
    at: number,
  ): number | undefined => {
    const span = view.spans.find((s) => s.from < at && at < s.to);
    for (let i = span?.from ?? at; i < (span?.to ?? at); i++) {
      if (restoreChanges(trace[i]) !== undefined) {
        return i;
      }
    }

    return undefined;
  };
  const theirs = batchOf(reference, views[0], r);
  const ours = batchOf(candidate, views[1], c);
  if (theirs !== undefined && ours !== undefined) {
    return acrossChangeset(reference, candidate, views, theirs, ours);
  }

  return theirs === undefined && ours === undefined
    ? acrossChangeset(reference, candidate, views, r, c, [])
    : undefined;
}

function acrossChangeset(
  reference: readonly TraceEntry[],
  candidate: readonly TraceEntry[],
  [ref, cand]: [HistoryView, HistoryView],
  r: number,
  c: number,
  noBatch?: [],
): "across" | "fromEnd" | undefined {
  // `noBatch`: neither engine's restore wrote a batch (`navigatedAcross`);
  // `r` and `c` are the navigate calls and the restore wrote nothing.
  const restored = noBatch ?? restoreChanges(candidate[c]);
  if (
    (noBatch === undefined && restoreChanges(reference[r]) === undefined) ||
    restored === undefined
  ) {
    return undefined;
  }
  const theirs = backOf(reference, ref, r);
  const ours = backOf(candidate, cand, c);
  if (
    theirs === undefined ||
    ours === undefined ||
    theirs.step !== ours.step ||
    theirs.from !== ours.from ||
    theirs.fromId !== ours.fromId
  ) {
    return undefined;
  }
  for (const set of cand.changesets) {
    if (
      set.beganAt >= c ||
      !ref.changesets.some(
        (x) => x.start === set.start && x.end === set.end && x.beganAt < r,
      )
    ) {
      continue;
    }
    // The second form (the L13 gate's run 4, deep seed 24301): a `back` of
    // n steps, two or more, from the changeset's own end. 1.35 lands on its
    // start and stays; the engine takes the changeset as one step and the
    // other n - 1 before it (to the first snapshot at most). The facts the
    // engine's restore leaves must equal the snapshot it took at the index
    // it lands on, and the restore writes no fact that snapshot lacks.
    const startAt = ours.ids.indexOf(set.start);
    if (
      ours.fromId === set.end &&
      theirs.toId === set.start &&
      ours.steps !== undefined &&
      ours.steps >= 2 &&
      ours.steps === theirs.steps &&
      startAt > 0 &&
      ours.to === Math.max(0, startAt - (ours.steps - 1))
    ) {
      const snapshot = snapshotFacts(candidate, ours.toId, c);
      const after = factsBefore(candidate, c + 1);
      if (
        snapshot !== undefined &&
        snapshot.size > 0 &&
        [...snapshot].every(([k, v]) => after.get(k) === v) &&
        restored.every((x) => x.type === "set" && snapshot.has(x.key))
      ) {
        return "fromEnd";
      }
      continue;
    }
    // Where the engine must land (review fix 1): each of the `back`'s steps
    // taken in turn, a closed changeset as one of them, so the steps left
    // after this changeset's start go on before it. An engine that stops
    // on the start with steps left is not this form.
    const expected = landing(
      ours.ids,
      ours.from,
      ours.steps ?? 1,
      cand.changesets.filter((x) => x.beganAt < c),
    );
    if (
      ours.fromId < set.end ||
      expected === undefined ||
      startAt < 0 ||
      expected > startAt ||
      ours.to !== expected ||
      (ours.steps ?? 1) !== (theirs.steps ?? 1) ||
      theirs.toId <= set.start ||
      theirs.toId >= set.end
    ) {
      continue;
    }
    // The facts the restore must leave: on the changeset's start, the facts
    // when the changeset began; before it, the snapshot the engine took at
    // the index it lands on (as the second form reads it).
    const held =
      ours.toId === set.start
        ? factsBefore(candidate, set.beganAt)
        : snapshotFacts(candidate, ours.toId, c);
    const after = factsBefore(candidate, c + 1);
    if (
      held !== undefined &&
      held.size > 0 &&
      [...held].every(([k, v]) => after.get(k) === v) &&
      restored.every((x) => x.type === "set" && held.has(x.key))
    ) {
      return "across";
    }
  }

  return undefined;
}

/**
 * The index a `back` of `steps` from index `from` lands on when each step
 * is taken in turn and a closed changeset counts as one step (row (be);
 * core-next pin l8-history-rows-ba-bc-be): from a changeset's end, a step
 * goes to its start; any other step goes one index back; index 0 is the
 * floor. Undefined when a step would start strictly inside a changeset, or
 * a changeset's start is no longer among `ids`.
 */
function landing(
  ids: readonly number[],
  from: number,
  steps: number,
  sets: readonly ClosedChangeset[],
): number | undefined {
  let at = from;
  for (let n = 0; n < steps && at > 0; n++) {
    const id = ids[at];
    if (id === undefined) {
      return undefined;
    }
    const closed = sets.find((x) => x.end === id);
    if (closed !== undefined) {
      const start = ids.indexOf(closed.start);
      if (start < 0 || start >= at) {
        return undefined;
      }
      at = start;
    } else if (sets.some((x) => x.start < id && id < x.end)) {
      return undefined;
    } else {
      at -= 1;
    }
  }

  return at;
}

/** Whether a resolver's record tag (`a.r0`, an external record's) and a resolver id (`a::r0`, or `r0` in a case of one module) name the same resolver. */
function tagNames(tag: string, id: string): boolean {
  return id.includes("::")
    ? id.replace("::", ".") === tag
    : tag.endsWith(`.${id}`);
}

/** An external record of a resolver's run: `[what, tag, attempt]` ("start", "wrote", "aborted"). */
function runRecord(
  e: TraceEntry | undefined,
): { what: string; tag: string; attempt: number } | undefined {
  const data = e?.k === "external" ? e.data : undefined;

  return Array.isArray(data) &&
    data.length === 3 &&
    typeof data[0] === "string" &&
    typeof data[1] === "string" &&
    LIKE.resolverTag?.(data[1]) === true &&
    typeof data[2] === "number"
    ? { what: data[0], tag: data[1], attempt: data[2] }
    : undefined;
}

/** The resolver a hook or observe record of a finished run names: onResolverComplete, resolver.complete, onRequirementMet or requirement.met. */
function completedResolver(e: TraceEntry | undefined): string | undefined {
  let named: Json | undefined;
  if (e?.k === "hook") {
    named =
      e.hook === "onResolverComplete"
        ? e.args[0]
        : e.hook === "onRequirementMet"
          ? e.args[1]
          : undefined;
  } else if (e?.k === "observe") {
    const event = e.event as Record<string, Json> | null;
    named =
      event?.type === "resolver.complete"
        ? event.resolver
        : event?.type === "requirement.met"
          ? event.byResolver
          : undefined;
  }

  return typeof named === "string" ? named : undefined;
}

/** Whether record `e` is hook `hook` naming, first, the resolver of `tag`. */
function hookOf(e: TraceEntry | undefined, hook: string, tag: string): boolean {
  return (
    e?.k === "hook" &&
    e.hook === hook &&
    typeof e.args[0] === "string" &&
    tagNames(tag, e.args[0])
  );
}

const FACT_WRITE_HOOKS: readonly string[] = [
  "onFactSet",
  "onFactsBatch",
  "onFactDelete",
];

/**
 * Mark `Difference.afterPausedThrow` (row (ay)'s thrown form; nightly seed
 * 282449414): a navigation that throws while history is paused. Both
 * engines throw from the restore (an import turned a Date fact into an ISO
 * string, so the restore fails validation); 1.35's restore clears the
 * pause in its finally even so, and 2.0 keeps it (row (ay)). After that,
 * 1.35's next write takes a snapshot 2.0 does not, and a later navigation
 * can throw on 1.35 only. Marked: each difference in a step after a
 * navigation step (`NAVIGATION_OPS`) at which both traces hold a `threw`
 * record of that step (`where` "step i") and a `pause` step's pause was
 * set (no `resume` since it), with no `resume`, `destroy`, `twin` or
 * `restore` step after the navigation up to and including the
 * difference's step. A navigation that did not throw, or threw on one
 * engine only, marks nothing. Returns `differences`, marked in place.
 * Self-test: diff/self/l13-ay-throw-while-paused.test.ts.
 */
export function markAfterPausedThrow(
  differences: Difference[],
  reference: readonly TraceEntry[],
  candidate: readonly TraceEntry[],
): Difference[] {
  const threw = (trace: readonly TraceEntry[]) =>
    new Set(
      trace.flatMap((e) =>
        e.k === "threw" && /^step \d+$/.test(e.where)
          ? [Number(e.where.slice(5))]
          : [],
      ),
    );
  const both = threw(reference);
  if (both.size === 0) {
    return differences;
  }
  const theirs = threw(candidate);
  const ops = [...stepOps(reference as TraceEntry[])].sort(
    (a, b) => a[0] - b[0],
  );
  // The steps from which a difference is marked: each paused navigation
  // that threw on both, until a step that ends what it explains.
  const from: number[] = [];
  let paused = false;
  for (const [i, op] of ops) {
    if (op === "pause") {
      paused = true;
    } else if (op === "resume") {
      paused = false;
    }
    if (
      op === "resume" ||
      op === "destroy" ||
      op === "twin" ||
      op === "restore"
    ) {
      from.push(-i - 1);
    } else if (
      paused &&
      NAVIGATION_OPS.has(op) &&
      both.has(i) &&
      theirs.has(i)
    ) {
      from.push(i);
    }
  }
  if (!from.some((i) => i >= 0)) {
    return differences;
  }
  for (const d of differences) {
    let open = false;
    for (const i of from) {
      const at = i >= 0 ? i : -i - 1;
      if (at >= d.step) {
        break;
      }
      open = i >= 0;
    }
    // A reset at the difference's own step closes it too.
    if (open && from.some((i) => i < 0 && -i - 1 === d.step)) {
      open = false;
    }
    if (open) {
      d.afterPausedThrow = true;
    }
  }

  return differences;
}

/**
 * Mark `Difference.afterRetryWrite` (the L13 gate's run 4, GATE-1 row a's
 * knock-on; deep seed 1): a `missing` completion record of a resolver's
 * run, one 1.35 made and the engine lacks ("wrote", onResolverComplete,
 * resolver.complete, onRequirementMet or requirement.met), where
 *
 * 1. the record is of run `m` of resolver X on 1.35: its "wrote" record
 *    says so, and for the others the nearest record of X's runs before it
 *    on 1.35 is that "wrote";
 * 2. the engine never reports run `m`'s write, and in the difference's own
 *    step it cancels X (onResolverCancel) while run `m` is the last it
 *    started;
 * 3. that cancel is in the pass right after another resolver's write: going
 *    back from the cancel, one onReconcileStart, no onReconcileEnd and no
 *    fact record (onFactSet, onFactsBatch, onFactDelete) come before the
 *    nearest "wrote", which is of run `n` of a resolver R other than X;
 * 4. run `n` of R is row a's re-dispatch: `n` is 2 or more, the engine
 *    started it after it reported R's failure (onResolverError), and 1.35,
 *    which reports that failure too, never starts run `n`.
 *
 * So a completion the engine lacks with no cancel, with a cancel a step's
 * own write or 1.35's own run caused, or of a run the engine did finish, is
 * never marked. The case's boundary ("retry") is the entry's `when`.
 * Returns `differences`, marked in place. Self-tests:
 * diff/self/l13-gate-run4.test.ts.
 */
export function markAfterRetryWrite(
  differences: Difference[],
  reference: readonly TraceEntry[],
  candidate: readonly TraceEntry[],
): Difference[] {
  const judged = new Map<string, boolean>();
  for (const d of differences) {
    if (d.op !== "missing" || d.at.reference === undefined) {
      continue;
    }
    const at = d.at.reference;
    const record = reference[at];
    let run = runRecord(record);
    if (run === undefined) {
      const id = completedResolver(record);
      if (id === undefined) {
        continue;
      }
      for (let i = at - 1; i >= 0 && run === undefined; i--) {
        const x = runRecord(reference[i]);
        if (x !== undefined && tagNames(x.tag, id)) {
          run = x;
        }
      }
    }
    if (run === undefined || run.what !== "wrote") {
      continue;
    }
    const key = `${run.tag}|${run.attempt}|${d.step}`;
    let ok = judged.get(key);
    if (ok === undefined) {
      ok = canceledByRetryWrite(
        reference,
        candidate,
        run.tag,
        run.attempt,
        d.step,
      );
      judged.set(key, ok);
    }
    if (ok) {
      d.afterRetryWrite = true;
    }
  }

  return differences;
}

function canceledByRetryWrite(
  reference: readonly TraceEntry[],
  candidate: readonly TraceEntry[],
  tag: string,
  attempt: number,
  step: number,
): boolean {
  const is = (
    e: TraceEntry | undefined,
    what: string,
    t: string,
    n: number,
  ) => {
    const x = runRecord(e);

    return x?.what === what && x.tag === t && x.attempt === n;
  };
  if (candidate.some((e) => is(e, "wrote", tag, attempt))) {
    return false;
  }
  const from = candidate.findIndex((e) => e.k === "step" && e.i === step);
  if (from === -1) {
    return false;
  }
  for (let k = from + 1; k < candidate.length; k++) {
    const e = candidate[k] as TraceEntry;
    if (e.k === "step") {
      break;
    }
    if (!hookOf(e, "onResolverCancel", tag)) {
      continue;
    }
    // The run in flight: the last the engine started of this resolver.
    let started: number | undefined;
    for (let i = k - 1; i >= 0 && started === undefined; i--) {
      const x = runRecord(candidate[i]);
      if (x?.what === "start" && x.tag === tag) {
        started = x.attempt;
      }
    }
    if (started !== attempt) {
      continue;
    }
    // The write the cancelling pass follows.
    let wrote: { tag: string; attempt: number; at: number } | undefined;
    let passes = 0;
    for (let i = k - 1; i >= 0; i--) {
      const x = candidate[i] as TraceEntry;
      if (x.k === "step") {
        break;
      }
      if (x.k === "hook" && x.hook === "onReconcileStart") {
        passes++;
      } else if (
        x.k === "hook" &&
        (x.hook === "onReconcileEnd" || FACT_WRITE_HOOKS.includes(x.hook))
      ) {
        break;
      }
      const w = runRecord(x);
      if (w?.what === "wrote") {
        wrote = { tag: w.tag, attempt: w.attempt, at: i };
        break;
      }
    }
    if (
      wrote === undefined ||
      passes !== 1 ||
      wrote.tag === tag ||
      wrote.attempt < 2
    ) {
      continue;
    }
    const retried = wrote;
    // Row a's re-dispatch: started by the engine alone, after the failure
    // both engines reported.
    let startedAt = -1;
    for (let i = retried.at - 1; i >= 0 && startedAt === -1; i--) {
      if (is(candidate[i], "start", retried.tag, retried.attempt)) {
        startedAt = i;
      }
    }
    if (
      startedAt !== -1 &&
      candidate
        .slice(0, startedAt)
        .some((x) => hookOf(x, "onResolverError", retried.tag)) &&
      reference.some((x) => hookOf(x, "onResolverError", retried.tag)) &&
      !reference.some((x) => is(x, "start", retried.tag, retried.attempt))
    ) {
      return true;
    }
  }

  return false;
}

/** A compute record's derivation id: an onDerivationCompute hook's or a derivation.compute observation's. */
function computeIdOf(e: Json | undefined): string | undefined {
  const r = e as Record<string, Json> | null | undefined;
  if (r === null || typeof r !== "object") {
    return undefined;
  }
  const id =
    r.k === "hook" && r.hook === "onDerivationCompute"
      ? (r.args as Json[] | undefined)?.[0]
      : r.k === "observe" &&
          (r.event as Record<string, Json> | null)?.type ===
            "derivation.compute"
        ? (r.event as Record<string, Json>).id
        : undefined;

  return typeof id === "string" ? id : undefined;
}

/** The derivation a record names, of any id: a compute, an invalidation, another derivation observation or a notify. */
function namedDerivationOf(e: Json | undefined): string | undefined {
  const r = e as Record<string, Json> | null | undefined;
  if (r === null || typeof r !== "object" || Array.isArray(r)) {
    return undefined;
  }
  const event = r.event as Record<string, Json> | null | undefined;
  const id =
    r.k === "hook" &&
    typeof r.hook === "string" &&
    r.hook.startsWith("onDerivation")
      ? (r.args as Json[] | undefined)?.[0]
      : r.k === "observe" &&
          typeof event?.type === "string" &&
          event.type.startsWith("derivation.")
        ? event.id
        : r.k === "notify"
          ? r.id
          : undefined;

  return typeof id === "string" ? id : undefined;
}

/**
 * Row (bx)'s knock-on, a compute one or more steps earlier (the L13 gate's
 * run 3; deep seeds 1 and 2): for a compute record 1.35 made and the engine
 * lacks in step N, which no `by` entry files as a move, the engine's
 * unpaired extra computes of the same stream and kind in steps N - 1 and
 * before, nearest first, that are in the form
 * `Difference.beforeRead` names:
 *
 * 1. the engine's record equals 1.35's as compared (`sameAsCompared`): the
 *    same derivation, the same value and, on the hook, the same
 *    dependencies;
 * 2. 1.35 makes no compute of that derivation, in that stream, after the
 *    last record both engines share before the engine's compute and before
 *    its own record: 1.35's record is its next compute of it, the read that
 *    found it stale, so the engine's compute is no later than that read and
 *    never moves past it;
 * 3. no other record of that derivation (a compute, an invalidation or a
 *    notify) differs from the engine's step to 1.35's, but the same move
 *    in the twin stream (the hook and the observation are one compute): one
 *    extra in the engine's step and one missing in 1.35's.
 *
 * Whether a signed entry covers the move (its triggers, `same`, bound) is
 * `fileMoves`'s question. Self-tests: diff/self/l13-gate-run3.test.ts.
 */
class EarlyComputes {
  private readonly extras = new Map<string, Difference[]>();
  private named: Map<string, Difference[]> | undefined;

  constructor(
    private readonly differences: readonly Difference[],
    private readonly reference: readonly TraceEntry[],
  ) {
    for (const d of differences) {
      if (d.op === "extra" && computeIdOf(d.candidate) !== undefined) {
        const key = `${d.engine}\u0000${d.stream}\u0000${d.kind}`;
        const list = this.extras.get(key);
        if (list) {
          list.push(d);
        } else {
          this.extras.set(key, [d]);
        }
      }
    }
  }

  /** The differences that name derivation `id`, in order. */
  private of(id: string): readonly Difference[] {
    if (this.named === undefined) {
      this.named = new Map();
      for (const d of this.differences) {
        const ids = new Set(
          [d.reference, d.candidate, d.record, d.candidateRecord]
            .map(namedDerivationOf)
            .filter((x): x is string => x !== undefined),
        );
        for (const x of ids) {
          const list = this.named.get(x);
          if (list) {
            list.push(d);
          } else {
            this.named.set(x, [d]);
          }
        }
      }
    }

    return this.named.get(id) ?? [];
  }

  *before(
    m: Difference,
    taken: ReadonlySet<Difference>,
  ): Generator<Difference> {
    const id = computeIdOf(m.reference);
    if (m.op !== "missing" || id === undefined) {
      return;
    }
    const list =
      this.extras.get(`${m.engine}\u0000${m.stream}\u0000${m.kind}`) ?? [];
    // The extras are in the engine's order, so their steps never fall: the
    // last one at or before step N - 1, by halving.
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((list[mid] as Difference).step <= m.step - 1) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    let scanned = 0;
    for (let i = lo - 1; i >= 0; i--) {
      const e = list[i] as Difference;
      if (taken.has(e)) {
        continue;
      }
      if (++scanned > MOVE_SCAN) {
        return;
      }
      if (this.inForm(m, e, id)) {
        yield e;
      }
    }
  }

  private inForm(m: Difference, e: Difference, id: string): boolean {
    if (!sameAsCompared(m.reference, e.candidate)) {
      return false;
    }
    for (let i = e.shared.reference + 1; i < (m.at.reference as number); i++) {
      const r = this.reference[i] as TraceEntry;
      if (r.k === m.stream && computeIdOf(r as Json) === id) {
        return false;
      }
    }
    let twinExtra = 0;
    let twinMissing = 0;
    for (const o of this.of(id)) {
      if (o === m || o === e || o.engine !== m.engine) {
        continue;
      }
      if (o.step < e.step || o.step > m.step) {
        continue;
      }
      const twin = o.stream !== m.stream;
      if (
        twin &&
        o.op === "extra" &&
        o.step === e.step &&
        computeIdOf(o.candidate) === id &&
        ++twinExtra === 1
      ) {
        continue;
      }
      if (
        twin &&
        o.op === "missing" &&
        o.step === m.step &&
        computeIdOf(o.reference) === id &&
        ++twinMissing === 1
      ) {
        continue;
      }

      return false;
    }

    return true;
  }
}

/** How many unpaired extras of a step `fileMoves` tries for one missing record. */
export const MOVE_SCAN = 32;

/**
 * File moves (`Difference.op` "moved"): a missing record in step N and the
 * first unpaired extra record of the same engine, stream and kind in step
 * N + 1 (or, failing that, N - 1: `by` -1, the engine's record one step
 * earlier) become one move, at the missing record's place, but only where a
 * signed entry with op `moved` (and the same `by`) covers that move (`covers`, with the case's
 * triggers); every other pair stays a missing and an extra, so no existing
 * entry sees its differences change shape. A move's other fields are
 * compared as a matched pair's are: each field that differs is a `changed`
 * difference of its own, after the move. Its shared match point is the
 * earlier of the two records' (`SharedPoint`: the chain is ordered in both
 * traces at once). Self-tests: diff/self/moved.test.ts.
 */
export function fileMoves(
  name: string,
  differences: Difference[],
  divergences: Divergence[],
  triggers?: readonly string[],
  steps?: ReadonlyMap<number, string>,
  reference?: readonly TraceEntry[],
): Difference[] {
  const movers = divergences.filter((div) => div.op === "moved");
  if (movers.length === 0) {
    return differences;
  }
  // The L13 gate's run 3: a compute one or more steps earlier, before
  // 1.35's next read (`beforeRead`). Only with 1.35's trace to read.
  const early =
    reference !== undefined && movers.some((div) => div.beforeRead === true)
      ? new EarlyComputes(differences, reference)
      : undefined;
  const taken = new Set<Difference>();
  const filed = new Map<Difference, Difference[]>();
  // The extra records by engine, stream, kind and step, in order: one pass,
  // so a case with a long cascade of differences stays linear.
  const key = (d: Difference, step: number) =>
    `${d.engine}\u0000${d.stream}\u0000${d.kind}\u0000${step}`;
  const extras = new Map<string, Difference[]>();
  for (const d of differences) {
    if (d.op === "extra") {
      const list = extras.get(key(d, d.step));
      if (list) {
        list.push(d);
      } else {
        extras.set(key(d, d.step), [d]);
      }
    }
  }
  for (const m of differences) {
    if (m.op !== "missing") {
      continue;
    }
    // One step later first (the first kind of move), then one step earlier.
    let moved: Difference | undefined;
    let x: Difference | undefined;
    // Then, L12 gate run 4, earlier in the same step (`by` 0). Of the
    // unpaired extras of that step, the first one a signed entry covers as a
    // move (an entry with `same` covers only a move between equal ids).
    for (const by of [1, -1, 0] as const) {
      // At most MOVE_SCAN untaken extras each: a runaway case's step can
      // hold a cascade of thousands, and the scan stays linear.
      let scanned = 0;
      for (const e of extras.get(key(m, m.step + by)) ?? []) {
        if (taken.has(e)) {
          continue;
        }
        if (++scanned > MOVE_SCAN) {
          break;
        }
        if (
          by === 0 &&
          comparePositions(latestPosition(e), latestPosition(m), 3) >= 0
        ) {
          continue;
        }
        const { raw: _raw, ...base } = m;
        const candidate: Difference = {
          ...base,
          op: "moved",
          ...(by === 1 ? {} : { by }),
          candidate: e.candidate,
          at: { reference: m.at.reference, candidate: e.at.candidate },
          where: { reference: m.where.reference, candidate: e.where.candidate },
          shared:
            m.shared.reference <= e.shared.reference ? m.shared : e.shared,
        };
        if (
          movers.some((div) =>
            covers(div, name, candidate, triggers, steps, differences),
          )
        ) {
          moved = candidate;
          x = e;
          break;
        }
      }
      if (moved) {
        break;
      }
    }
    if (!moved && early) {
      for (const e of early.before(m, taken)) {
        const { raw: _raw, ...base } = m;
        const candidate: Difference = {
          ...base,
          op: "moved",
          by: e.step - m.step,
          beforeRead: true,
          candidate: e.candidate,
          at: { reference: m.at.reference, candidate: e.at.candidate },
          where: { reference: m.where.reference, candidate: e.where.candidate },
          shared:
            m.shared.reference <= e.shared.reference ? m.shared : e.shared,
        };
        if (
          movers.some((div) =>
            covers(div, name, candidate, triggers, steps, differences),
          )
        ) {
          moved = candidate;
          x = e;
          break;
        }
      }
    }
    if (!moved || !x) {
      continue;
    }
    const move = moved;
    taken.add(x);
    const fields: { path: string; reference?: Json; candidate?: Json }[] = [];
    diffJson(m.reference, x.candidate, "", fields);
    filed.set(m, [
      move,
      ...fields.map((f) => ({
        ...move,
        op: "changed" as const,
        path: f.path,
        reference: f.reference,
        candidate: f.candidate,
        record: m.reference,
      })),
    ]);
  }

  return differences.flatMap((d) =>
    taken.has(d) ? [] : (filed.get(d) ?? [d]),
  );
}

export async function runScenario(
  def: ScenarioDef,
  opts: RunOptions = {},
): Promise<ScenarioResult> {
  const [v1, local, v2] = engines() as [
    EngineHandle,
    EngineHandle,
    EngineHandle | undefined,
  ];
  const reference = opts.wrapReference ? opts.wrapReference(v1) : v1;
  const candidates = opts.candidates ?? [
    opts.wrapCandidate ? opts.wrapCandidate(local) : local,
    ...(v2 && v2Runs(def.layer) ? [v2] : []),
  ];
  const divergences = opts.divergences ?? readDivergences();

  const limit = def.budget ?? RUN_BUDGET;
  // The shared wait (`SettleDrain`; Jason, 2026-11-07: "One shared wait
  // (Recommended)"): run the reference and v2 under each round's targets
  // until every settle step ends at the same fake time on both.
  const twoOh = def.settleDrain ? candidates.find(drainsDetached) : undefined;
  let targets: ReadonlyMap<number, number> = new Map();
  let judge: ReadonlySet<number> = new Set();
  let firstRun: BudgetedRun;
  let twoRun: BudgetedRun | undefined;
  let rounds = 0;
  for (;;) {
    rounds++;
    firstRun = await runBudgeted(reference, def, limit, limit, targets, judge);
    twoRun =
      twoOh && !firstRun.runaway
        ? await runBudgeted(
            twoOh,
            def,
            limit,
            firstRun.fired,
            targets,
            judge,
            new Map(firstRun.waits.map((w) => [w.step, w.quietAt ?? w.endAt])),
          )
        : undefined;
    const next =
      twoRun && !twoRun.runaway
        ? nextTargets(firstRun.waits, twoRun.waits, targets, judge)
        : undefined;
    if (!next || rounds >= SHARED_WAIT_ROUNDS) {
      break;
    }
    ({ targets, judge } = next);
  }
  const first = firstRun.trace;
  if (firstRun.runaway) {
    // Nothing to compare: the reference itself does not settle.
    return {
      name: def.name,
      ok: false,
      nondeterministic: [],
      differences: [],
      unexplained: [],
      advisories: [],
      used: [],
      ended: [],
      compared: [],
      traces: { reference: first, candidate: [] },
      runaway: true,
      hung: [],
      discarded: [],
      fired: firstRun.fired,
      drained: firstRun.drained,
      report: `runaway in scenario "${def.name}": the reference (${reference.name}) made more than ${limit} timer callbacks, so the case never settles and is not compared`,
    };
  }
  // Which engine was live at the cap first: the reference (discarded,
  // whether or not v2 was live too) or v2 alone (a 2.0 bug).
  const refLive = firstLive(firstRun.waits);
  const twoLive = twoRun ? firstLive(twoRun.waits) : undefined;
  const twoAlone =
    twoLive !== undefined &&
    (refLive === undefined || twoLive.step < refLive.step);
  if (firstRun.drainPastBound && !twoAlone) {
    // Nothing to compare: the reference's batches never settle (Jason, 2026-11-07: "Discard, own count (Recommended)").
    const both = twoLive !== undefined && refLive !== undefined;

    return {
      name: def.name,
      ok: false,
      nondeterministic: [],
      differences: [],
      unexplained: [],
      advisories: [],
      used: [],
      ended: [],
      compared: [],
      traces: { reference: first, candidate: [] },
      runaway: false,
      neverSettles: true,
      bothLive: both,
      hung: [],
      discarded: [],
      fired: firstRun.fired,
      drained: firstRun.drained,
      sharedRounds: rounds,
      report: `never settles in scenario "${def.name}": on the reference (${reference.name}) ${firstRun.drainProblem}${both ? `, and on ${twoOh?.name} too (at step ${twoLive.step}: ${twoLive.live})` : ""}, so the case is discarded, not compared`,
    };
  }
  const againRun = await runBudgeted(
    reference,
    def,
    limit,
    limit,
    targets,
    judge,
  );
  const again = againRun.trace;
  const theirs: Record<string, TraceEntry[]> = {};
  const hung: string[] = [];
  const problems: string[] = [];
  if (againRun.runaway) {
    hung.push(`${reference.name} (second run)`);
    problems.push(
      `reference engine is not deterministic in scenario "${def.name}": its second run made more than ${limit} timer callbacks, the first ${firstRun.fired}`,
    );
  }
  for (const [label, run] of [
    [reference.name, firstRun],
    [`${reference.name} (second run)`, againRun],
  ] as const) {
    if (run.drainProblem) {
      problems.push(`${label} in scenario "${def.name}": ${run.drainProblem}`);
    }
  }
  let twoOnlyLive: string | undefined;
  // Only v2 live at the cap: a 2.0 bug, unless an `ends` stop on v2 came
  // first (judged once `ended` is known, after the comparison).
  let twoOnlyAt = "";
  if (twoAlone && twoOh) {
    const ref = firstRun.waits.find((w) => w.step === twoLive.step);
    twoOnlyAt = `at step ${twoLive.step} ${twoOh.name} still had a batch live at the shared wait's cap (${twoLive.live}) while the reference's batches had finished by ${ref?.quietAt ?? ref?.endAt ?? "?"} ms (its handlers wrote ${twoLive.writeAfterAbort ?? 0} time(s) after an abort during the wait)`;
  } else if (rounds >= SHARED_WAIT_ROUNDS && twoRun) {
    if (nextTargets(firstRun.waits, twoRun.waits, targets, judge)) {
      problems.push(
        `scenario "${def.name}": the shared wait found no common end time in ${SHARED_WAIT_ROUNDS} rounds`,
      );
    }
  }
  const runaways = new Map<string, number | undefined>();
  let drainedDetached = 0;
  const settleTimes: Record<string, number[]> = {
    [reference.name]: firstRun.waits.map((w) => w.endAt),
  };
  for (const engine of candidates) {
    const run =
      engine === twoOh && twoRun
        ? twoRun
        : await runBudgeted(engine, def, limit, firstRun.fired, targets, judge);
    theirs[engine.name] = run.trace;
    settleTimes[engine.name] = run.waits.map((w) => w.endAt);
    drainedDetached += run.drainedDetached;
    if (run.drainProblem) {
      problems.push(
        `${engine.name} in scenario "${def.name}": ${run.drainProblem}`,
      );
    }
    if (run.runaway) {
      runaways.set(engine.name, run.pastReferenceAt);
    }
  }

  const nondeterministic = compareFull(first, again, "v1 (second run)");
  const differences: Difference[] = [];
  const advisories: string[] = [];
  const steps = stepOps(first);
  for (const [engine, trace] of Object.entries(theirs)) {
    const retried = markAfterPausedThrow(
      markAfterRetryWrite(
        markAcrossChangeset(
          markReportedTwice(
            markMispaired(
              markAfterCancel(
                markAfterError(
                  markAfterMet(
                    markStale(compareContract(first, trace, engine), first),
                    first,
                    trace,
                  ),
                  first,
                  trace,
                ),
                first,
                trace,
              ),
              first,
              trace,
            ),
            first,
            trace,
          ),
          first,
          trace,
        ),
        first,
        trace,
      ),
      first,
      trace,
    );
    const compared = markStaleLed(retried, first, trace);
    const contractDiffs = fileMoves(
      def.name,
      compared,
      divergences,
      def.triggers,
      steps,
      first,
    );
    // A loop, not push(...contractDiffs): a case one engine drives far from
    // the reference (an approved quirk that cascades) can yield more
    // differences than a call may take as arguments, and spreading them
    // threw RangeError before `explain` could stop the comparison.
    for (const d of contractDiffs) {
      differences.push(d);
    }
    const contractKeys = new Set(
      compared.map((d) => `${d.at.reference}|${d.at.candidate}|${d.path}`),
    );
    for (const d of compareFull(first, trace, engine)) {
      if (!contractKeys.has(`${d.at.reference}|${d.at.candidate}|${d.path}`)) {
        advisories.push(`incidental: ${describeDifference(d)}`);
      }
    }
    if (contractDiffs.length === 0) {
      const order = interleaving(first, trace);
      if (order) {
        advisories.push(`interleaving on ${engine}: ${order}`);
      }
    }
  }
  const { unexplained, used, ended, covered } = explain(
    def.name,
    differences,
    divergences,
    def.triggers,
    steps,
  );
  // An `ends` stop on v2 before it outworked the reference (its record
  // before v2's clock reached the reference's wait end, `stopsBefore` with
  // `cutAt`): the comparison had already ended, so v2 alone live at the
  // cap is discarded after the stop (Jason, 2026-11-08: "Use 'Discard after the stop' (Recommended)").
  // Otherwise it is a 2.0 bug.
  const discarded: string[] = [];
  const afterStop: { engine: string; id: string; wait: boolean }[] = [];
  if (twoAlone && twoOh) {
    const stop = ended.find((e) => e.engine === twoOh.name);
    if (stop && stopsBefore(stop.at, theirs[twoOh.name] ?? [], twoLive.cutAt)) {
      discarded.push(twoOh.name);
      afterStop.push({ engine: twoOh.name, id: stop.id, wait: true });
      advisories.push(
        `2.0-only live after the stop by ${stop.id}: ${twoOnlyAt}, once that \`ends\` entry had ended the comparison (its record came before ${twoOh.name}'s clock reached the reference's wait end); discarded after the stop, not a 2.0 bug (Jason, 2026-11-08: "Use 'Discard after the stop' (Recommended)")`,
      );
    } else {
      twoOnlyLive = `2.0-only live: ${twoOnlyAt}, ${stop ? `and the stop by ${stop.id} came only after ${twoOh.name} had outworked the reference` : "with no `ends` stop before it"}; a 2.0 bug (Jason, 2026-11-07: "One shared wait (Recommended)")`;
      problems.unshift(
        `${twoOh.name} in scenario "${def.name}": ${twoOnlyLive}`,
      );
    }
  }
  for (const e of ended) {
    advisories.push(
      `ended on ${e.engine} by ${e.id} at ${describeDifference(e.at)}: ${e.dropped} later difference(s) not compared`,
    );
  }
  // An engine under test that passes the budget is a hang, unless an `ends`
  // stop on that same engine came before the runaway started (before it
  // outworked the reference, `stopsBefore`): then the comparison had
  // already ended and the case is discarded (Jason, 2026-11-02: "Discard
  // after the stop"), counted toward the runaway limit.
  for (const [engine, at] of runaways) {
    const stop = ended.find((e) => e.engine === engine);
    if (stop && stopsBefore(stop.at, theirs[engine] ?? [], at)) {
      if (!discarded.includes(engine)) {
        discarded.push(engine);
        afterStop.push({ engine, id: stop.id, wait: false });
      }
      advisories.push(
        `runaway on ${engine} after the stop by ${stop.id}: more than ${limit} timer callbacks once the comparison had ended; discarded, not a hang`,
      );
      continue;
    }
    hung.push(engine);
    problems.push(
      `hang in scenario "${def.name}": ${engine} made more than ${limit} timer callbacks where the reference settled after ${firstRun.fired}`,
    );
  }
  // A drawn delay is incidental to the comparison but must stay in bounds,
  // on the reference and on every engine under test: the same values the
  // comparison masks (the reference's drawn resolvers) are checked.
  for (const problem of logProjectionProblems(
    again,
    def.triggers?.includes("loggingPlugin") === true,
  )) {
    problems.push(
      `${reference.name} (second run) in scenario "${def.name}": ${problem}`,
    );
  }
  const drawn = drawnResolvers(first);
  for (const [engine, trace] of [
    [reference.name, first],
    ...Object.entries(theirs),
  ] as [string, TraceEntry[]][]) {
    for (const problem of drawProblems(trace, drawn)) {
      problems.push(`${engine} in scenario "${def.name}": ${problem}`);
    }
    for (const problem of traceIdProblems(trace)) {
      problems.push(`${engine} in scenario "${def.name}": ${problem}`);
    }
    for (const problem of logProjectionProblems(
      trace,
      def.triggers?.includes("loggingPlugin") === true,
    )) {
      problems.push(`${engine} in scenario "${def.name}": ${problem}`);
    }
  }

  const report = [
    ...problems,
    formatReport(
      def.name,
      "reference engine is not deterministic",
      nondeterministic,
      first,
      { "v1 (second run)": again },
      "v1",
    ),
    formatReport(def.name, "engines differ", unexplained, first, theirs, "v1"),
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    name: def.name,
    ok:
      hung.length === 0 &&
      problems.length === 0 &&
      nondeterministic.length === 0 &&
      unexplained.length === 0,
    nondeterministic,
    differences,
    unexplained,
    advisories,
    used,
    covered,
    ended,
    compared: Object.keys(theirs),
    traces: {
      reference: first,
      candidate: theirs[candidates[0]?.name ?? ""] ?? [],
    },
    engineTraces: theirs,
    runaway: false,
    hung,
    discarded,
    ...(afterStop.length > 0 ? { afterStop } : {}),
    fired: firstRun.fired,
    drained: firstRun.drained,
    drainedDetached,
    sharedRounds: rounds,
    ...(twoOnlyLive ? { twoOnlyLive } : {}),
    ...(def.settleDrain ? { settleTimes } : {}),
    report,
  };
}

// ---------------------------------------------------------------------------
// Census logs

/**
 * `DIFF_LOG_DIR` (set by the census) collects what the run did that a test
 * cannot assert on its own: which divergences were used, which hooks fired,
 * how many fuzz runs ran.
 */
function logLines(file: string, lines: string[]): void {
  const dir = process.env.DIFF_LOG_DIR;
  if (dir && lines.length > 0) {
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, file), lines.map((l) => `${l}\n`).join(""));
  }
}

/** Record a run's used divergences and fired hooks for the census. */
export function logResult(result: ScenarioResult): void {
  logLines("divergences-used.txt", result.used);
  logLines(
    "excuses-used.txt",
    (result.covered ?? []).flatMap((c) =>
      c.excuse === undefined ? [] : [`${c.id}\t${c.excuse}`],
    ),
  );
  // The fingerprint migration (scripts/fingerprint-divergences.ts) reads
  // every covered difference's payload.
  if (process.env.DIFF_COVERAGE_LOG) {
    if (result.name === FUZZ_SCENARIO) {
      logLines(
        "fuzz-differences.jsonl",
        result.differences.map((d) =>
          JSON.stringify({
            stream: d.stream,
            kind: d.kind,
            engine: d.engine,
            op: d.op,
            path: d.path,
            reference: d.reference,
            candidate: d.candidate,
          }),
        ),
      );
    }
    logLines(
      "covered.jsonl",
      (result.covered ?? []).map((c) =>
        JSON.stringify({
          scenario: result.name,
          id: c.id,
          excuse: excuseFor(c.difference),
        }),
      ),
    );
  }
  logLines("hooks-fired.txt", [
    ...new Set(
      result.traces.reference.flatMap((e) => (e.k === "hook" ? [e.hook] : [])),
    ),
  ]);
}

/** What a fuzz run counts, case by case (diff/fuzz/fuzz.test.ts). */
export interface FuzzTally {
  ran: number;
  /** Discarded cases: the reference's runaways and those in `afterStop`. */
  runaway: number;
  /**
   * Of `runaway`, cases discarded after an `ends` stop
   * (`ScenarioResult.discarded`), not the reference's: an engine under test
   * ran away past the timer budget, or (`afterStopAtWait`) v2 alone was
   * live at the shared wait's cap (Jason, 2026-11-08: "Use 'Discard after the stop' (Recommended)").
   */
  afterStop: number;
  afterStopAtWait: number;
  /** The `ends` entries behind those discards, with how many each. */
  afterStopBy: Record<string, number>;
  /** Compared cases that v2 took part in. */
  onV2: number;
  mostFired: number;
  /** Compared cases an `ends` divergence stopped (on any engine). */
  ended: number;
  /** The sum of the step each ended case stopped at, for the mean. */
  endedSteps: number;
  /** Ended cases that stopped at step 0: nothing after setup was compared. */
  endedAtStep0: number;
  /** Compared cases where the reference's clock advanced in the shared wait. */
  drained: number;
  /** Compared cases where v2's clock advanced in the shared wait. */
  drainedDetached: number;
  /** Compared cases the shared wait needed more than one round for. */
  sharedRerun: number;
  /** Compared cases that failed because only v2 was live at the cap. */
  twoOnlyLive: number;
  /** Of `neverSettles`, cases where v2 was live at the cap too. */
  bothLive: number;
  /**
   * Discarded cases whose reference's batches were live at the shared wait's cap
   * (`ScenarioResult.neverSettles`): not in `runaway`, and capped on their
   * own (maxNeverSettles, max(1% of cases, 5); Jason, 2026-11-12: "Raise the floor to 5 (Recommended)"; Jason, 2026-11-07: "Discard, own count (Recommended)").
   */
  neverSettles: number;
}

/** A tally before the first case. */
export function newFuzzTally(): FuzzTally {
  return {
    ran: 0,
    runaway: 0,
    afterStop: 0,
    afterStopAtWait: 0,
    afterStopBy: {},
    onV2: 0,
    mostFired: 0,
    ended: 0,
    endedSteps: 0,
    endedAtStep0: 0,
    drained: 0,
    drainedDetached: 0,
    sharedRerun: 0,
    twoOnlyLive: 0,
    bothLive: 0,
    neverSettles: 0,
  };
}

/**
 * Count one fuzz case. A runaway is discarded: the reference's, or an
 * engine under test's after an `ends` stop (`discarded`; Jason, 2026-11-02:
 * "Discard after the stop"), both counted toward the one runaway limit.
 * Every other case is compared, whether it passed, failed or was ended by
 * an `ends` divergence (`explain`), so an ended case counts toward the
 * floors like any other.
 */
export function tallyCase(tally: FuzzTally, result: ScenarioResult): void {
  tally.ran++;
  if (result.neverSettles) {
    // Discarded, on its own count, never toward the runaway limit.
    tally.neverSettles++;
    if (result.bothLive) {
      tally.bothLive++;
    }

    return;
  }
  if (result.runaway) {
    tally.runaway++;

    return;
  }
  if (result.discarded.length > 0) {
    tally.runaway++;
    tally.afterStop++;
    const first = result.afterStop?.[0];
    if (first?.wait) {
      tally.afterStopAtWait++;
    }
    if (first) {
      tally.afterStopBy[first.id] = (tally.afterStopBy[first.id] ?? 0) + 1;
    }

    return;
  }
  if (result.compared.includes("v2")) {
    tally.onV2++;
  }
  tally.mostFired = Math.max(tally.mostFired, result.fired);
  if ((result.drained ?? 0) > 0) {
    tally.drained++;
  }
  if ((result.drainedDetached ?? 0) > 0) {
    tally.drainedDetached++;
  }
  if ((result.sharedRounds ?? 1) > 1) {
    tally.sharedRerun++;
  }
  if (result.twoOnlyLive) {
    tally.twoOnlyLive++;
  }
  if (result.ended.length > 0) {
    const step = Math.min(...result.ended.map((e) => e.at.step));
    tally.ended++;
    tally.endedSteps += step;
    if (step === 0) {
      tally.endedAtStep0++;
    }
  }
}

/**
 * Record that the fuzzer compared `runs` cases from `seed` (`v2` of them on
 * v2 as well), discarded `runaway` more (cases whose reference run passed
 * the budget, and `runawayAfterStop` of them where an engine under test
 * passed it after an `ends` stop), and how many of the compared cases an `ends` divergence
 * stopped and where (the census prints it, so a too-early stop shows).
 */
export function logFuzz(seed: number, tally: FuzzTally): void {
  logLines("fuzz.jsonl", [
    JSON.stringify({
      seed,
      runs: tally.ran - tally.runaway - tally.neverSettles,
      runaway: tally.runaway,
      runawayAfterStop: tally.afterStop,
      runawayAfterStopAtWait: tally.afterStopAtWait,
      afterStopBy: tally.afterStopBy,
      neverSettles: tally.neverSettles,
      drained: tally.drained,
      drainedDetached: tally.drainedDetached,
      sharedRerun: tally.sharedRerun,
      twoOnlyLive: tally.twoOnlyLive,
      bothLive: tally.bothLive,
      v2: tally.onV2,
      ended: tally.ended,
      endedSteps: tally.endedSteps,
      endedAtStep0: tally.endedAtStep0,
    }),
  ]);
}

/** `DIFF_DUMP=<dir>` writes each scenario's traces there, for reading. */
function dump(name: string, result: ScenarioResult): void {
  const dir = process.env.DIFF_DUMP;
  if (!dir) {
    return;
  }
  mkdirSync(dir, { recursive: true });
  const file = name.replace(/[^\w-]+/g, "-").slice(0, 80);
  for (const [side, trace] of Object.entries(result.traces)) {
    writeFileSync(
      join(dir, `${file}.${side}.jsonl`),
      trace.map((e) => JSON.stringify(e)).join("\n"),
    );
  }
}

// On globalThis, not module state: a dynamically imported scenario file can
// resolve this module as a separate instance.
const COLLECT = Symbol.for("directive.conformance.collect");
const collector = () =>
  (globalThis as Record<symbol, ScenarioDef[] | undefined>)[COLLECT];

/**
 * From now until `stopCollecting()`, `scenario()` records definitions into
 * the returned array instead of registering tests (for the source-fault
 * suite, which runs them against faulted engines). Vitest runs `describe`
 * bodies after the importing module finishes, so stop in a `beforeAll`,
 * once collection is over.
 */
export function startCollecting(): ScenarioDef[] {
  const defs: ScenarioDef[] = [];
  (globalThis as Record<symbol, ScenarioDef[] | undefined>)[COLLECT] = defs;

  return defs;
}

/**
 * `describe` for scenario files. While collecting it runs the body at once
 * and registers no suite (an empty suite fails in vitest).
 */
export function suite(name: string, body: () => void): void {
  if (collector()) {
    body();

    return;
  }
  describe(name, body);
}

export function stopCollecting(): void {
  delete (globalThis as Record<symbol, ScenarioDef[] | undefined>)[COLLECT];
}

/** Register a differential test; its layer comes from layers.rules.json. */
export function scenario(
  name: string,
  build: Build,
  steps: Step[],
  options: { seed?: number; observeDerivations?: boolean } = {},
): void {
  const collecting = collector();
  if (collecting) {
    collecting.push({
      name,
      build,
      steps,
      layer: readLayerRules().scenarios?.[name],
      ...options,
    });

    return;
  }
  it(name, async () => {
    const layer = readLayerRules().scenarios?.[name];
    expect(
      layer,
      `layers.rules.json scenarios has no layer for "${name}"`,
    ).toMatch(/^L\d+$/);
    const result = await runScenario({ name, build, steps, layer, ...options });
    logResult(result);
    dump(name, result);
    if (result.advisories.length > 0) {
      console.info(
        `[diff] advisory for "${name}":\n  ${result.advisories.slice(0, 10).join("\n  ")}`,
      );
    }
    expect(result.ok, result.report).toBe(true);
    // A scenario must record something beyond its own steps.
    expect(
      result.traces.reference.some((e) => e.k === "hook" || e.k === "state"),
    ).toBe(true);
  });
}
