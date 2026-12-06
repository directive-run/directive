/**
 * The L2 reconcile part: constraints → requirements → resolvers, driven by
 * the system core's async pass (core.ts `reconcile`).
 *
 * The core owns the pass and its timing: it runs on the kernel's lane (one
 * micro flush for every system on a scheduler), awaits effects only when an
 * effect returned a promise, then asks this part through three hooks:
 *
 * 1. `begin_` (pass start, synchronous): closes the pass's writer record,
 *    `key → stamps` of the writes since the last pass began (the same
 *    window as the core's pass keys).
 * 2. `evaluate_` (after effects): last pass's requirements when nothing a
 *    constraint read changed (synchronous, as 1.35's `evaluateUnaffected`),
 *    else the async evaluation the core awaits.
 * 3. `commit_` (same continuation as the core's pass end): diff against the
 *    previous set. A removed requirement whose run's own writes were the
 *    only change to what its constraint read is satisfied (RFC row 1); any
 *    other is canceled, or detached when its constraint is bound (RFC-0003).
 *    Each added one is dispatched with one baseline of the bound keys, read
 *    before any of them starts, then requeues are applied; answers the
 *    `onReconcileEnd` result.
 *
 * Follow-up passes (a run ended, a requeue, `disable()`) go through the core's
 * `schedule`, which asks the kernel's scheduler, so systems sharing one
 * flush in registration order. On the `micro` lane an ask whose microtask
 * finds a pass still open is dropped, as 1.35's scheduleReconcile is: a run
 * leaves flight (resolvers.ts) at 1.35's microtask, so the passes that
 * follow are 1.35's. A module with no constraints and no
 * resolvers defines no feature, so its pass is the L1 pass.
 */

import isDevelopment from "#is-development";
import { type ConstraintDef, createConstraints } from "./constraints.js";
import type {
  ErrorsFeature,
  ReconcileFeature,
  SystemContext,
  SystemPart,
} from "./core.js";
import { DERIVATION_DEP_PREFIX, describeDep } from "./facts.js";
import { evaluateKeySelector } from "./predicate.js";
import type { RequirementKeyFn, RequirementWithId } from "./requirements.js";
import { type ResolverDef, type Run, createResolvers } from "./resolvers.js";
import type { ModuleDefinition } from "./types.js";

/** Slots in a bound key's `[stamp, changes, dropped]` count triples. */
const CHANGED = 1;
const DROPPED = 2;

declare module "../kernel.js" {
  interface KernelFeatures {
    /** Added by `withReconcile` (reconcile.ts). */
    reconcile: ReconcileFeature;
  }
}

export const withReconcile: SystemPart = (context) => {
  const { constraints, resolvers } = context.module;
  /** The constraints, once the feature is built. */
  let built: ReturnType<typeof build> | undefined;
  const make = () => {
    built = build(context);
  };
  // 1.35's controls are there with or without a constraint: until one is
  // registered every id is unknown (its development warning) and none is
  // disabled.
  context.system.constraints = {
    disable(id: string) {
      if (isDevelopment && !built) {
        unknown("disable", id);
      }
      // Quirk e: a dependent it held back is asked again.
      if (built?.disable(id)) {
        context.schedule();
      }
    },
    // As 1.35 (constraints.ts:1600-1614, engine.ts:2610): enabling marks
    // it dirty and asks for no pass; the next pass evaluates it.
    enable(id: string) {
      if (isDevelopment && !built) {
        unknown("enable", id);
      }
      built?.enable(id);
    },
    isDisabled: (id: string) => !!built?.isDisabled(id),
  };
  if (
    !Object.keys(constraints ?? {}).length &&
    !Object.keys(resolvers ?? {}).length
  ) {
    // No feature: the core's pass stays exactly the L1 pass, until a
    // constraint or resolver is registered (L10).
    context.l2_ = make;
  } else {
    make();
  }
};

/** 1.35's warning for an id that is no constraint (constraints.ts:1582). */
const unknown = (verb: string, id: string) =>
  console.warn(`[Directive] constraints.${verb}("${id}") — no such constraint`);

const build = (context: SystemContext) => {
  const { kernel, module, system, reportError, schedule, settled } = context;
  const constraintDefs = (module.constraints ?? {}) as Record<
    string,
    ConstraintDef
  >;
  const resolverDefs = (module.resolvers ?? {}) as Record<string, ResolverDef>;
  const { hooks, clock, rng } = kernel;
  /** Builds a record only when `wants(at)` says it has a reader. */
  const emitter =
    (
      wants: (at: string) => boolean,
      send: (at: string, data: Record<string, unknown>) => void,
    ) =>
    (at: string, data: () => Record<string, unknown>) => {
      if (wants(at)) {
        send(at, data());
      }
    };
  // The pass's own records (requirement created, the constraint records)
  // go through the core's wants and emit: a pass still running when
  // destroy() is called reaches the plugins after it, as in 1.35 (#1097).
  const emit = emitter(context.wants_, context.emit_);
  // A resolver run's records (start, complete, error, cancel, retry, write
  // rejected, requirement met and canceled) go to the kernel's stream, which
  // destroy() closes: 2.0 reports nothing of a run after destroy(). Owner
  // rows "Approve 2.0's (Recommended)": row 352 (2026-11-10, an aborted
  // batch's late write) and the let-go row (2026-11-11, a let-go run that
  // finishes after destroy()).
  const emitRun = emitter(hooks.wants, hooks.emit);
  const keys: Record<string, RequirementKeyFn> = {};
  /** D4: a `key` given as field names (1.35's normalizeResolverKey). */
  const keyFn = (key: any): RequirementKeyFn =>
    Array.isArray(key) ? (req) => evaluateKeySelector(key, req as never) : key;
  for (const def of Object.values(resolverDefs)) {
    // No `?.`: an undefined or null definition is a TypeError here, as 1.35.
    if (def.key && typeof def.requirement === "string") {
      keys[def.requirement] = keyFn(def.key);
    }
  }
  /** Some constraint lists `abortOn` keys: only then is a baseline read. */
  let bindings = Object.values(constraintDefs).some(
    (def) => (def?.abortOn?.length ?? 0) > 0,
  );
  /** `id::reason` pairs already reported as binding disabled (1.35). */
  const disabledBinding = new Set<string>();
  /**
   * 1.35's getConstraintBinding: the constraint's `abortOn` keys, unless it
   * is async (declared, or found async at runtime). An async constraint
   * awaits between its answer and the dispatch, so it cannot be bound; that
   * is reported once per constraint and reason.
   */
  const bindingOf = (req: RequirementWithId): readonly string[] | undefined => {
    const id = req.fromConstraint;
    const def = bindings && id ? constraintDefs[id] : undefined;
    const keys = def?.abortOn;
    if (!keys || !keys.length) {
      return undefined;
    }
    if (!def.async && !constraints.isAsync(id)) {
      return keys;
    }
    const reason = def.async ? "async-declared" : "async-promoted";
    const once = `${id}::${reason}`;
    if (!disabledBinding.has(once)) {
      disabledBinding.add(once);
      if (isDevelopment) {
        console.warn(
          reason === "async-promoted"
            ? `[Directive] constraint '${id}': abortOn binding disabled because when() returned a Promise — convert to a synchronous when, mark the constraint async: true and accept the binding being off, or use a data-form when (always sync).`
            : `[Directive] Constraint "${id}" has \`abortOn\` but is async. Binding is disabled — async constraints cannot be bound. To enable abortOn, switch to a synchronous function-form when or a data-form when (always sync), and drop \`async: true\`.`,
        );
      }
      emit("constraint.binding.disabled", () => ({ id, reason }));
    }

    return undefined;
  };
  const constraints = createConstraints({
    defs: constraintDefs,
    facts: context.facts,
    derived: context.derived,
    tracker: context.tracker,
    keys,
    // Read live: a derivation may be registered later (L10).
    isDerivation: (name) =>
      !!module.derive && Object.hasOwn(module.derive, name),
    watch: context.watch,
    clock,
    // I2: `explain` only when the record is built (something listens), and
    // only for a data form: a second, untracked walk (E11, as 1.35).
    onEvaluate: (id, active) => {
      emit("constraint.evaluate", () => {
        const explain = constraints.explain_(id);

        return explain ? { id, active, explain } : { id, active };
      });
      // 1.35 walks whenever a plugin is installed (engine.ts:1248); only
      // development can tell, by its warnings.
      if (
        isDevelopment &&
        !context.wants_("constraint.evaluate") &&
        (kernel.features as any).plugins?.list.length
      ) {
        constraints.explain_(id);
      }
    },
    pred: context.pred_,
    onError(id, error) {
      const strategy = reportError("constraint", id, error);
      emit("constraint.error", () => ({ id, error }));
      if (strategy === "disable") {
        constraints.disable(id);
      }
    },
  });
  /**
   * Quirk (a): re-dispatches in a row per requirement id under "retry", at
   * most 3; a completed run, a retraction or stop() starts it over.
   */
  const redo = new Map<string, number>();
  /**
   * Candidate (p)'s bound, kept like quirk (a)'s count: retry-later requeues
   * in a row per requirement id, at most `maxRetries`, started over by the
   * same three things. Past it, it runs again only when raised anew.
   */
  const later = new Map<string, number>();
  /** Requirement ids a run asked to dispatch again (`context.requeue()`). */
  const requeued = new Set<string>();
  /** The requirement set the last commit acted on, by id. */
  let previous = new Map<string, RequirementWithId>();
  /** Requirement ids stop() canceled: quirk j dispatches them again. */
  const restart = new Set<string>();
  const resolvers = createResolvers({
    defs: resolverDefs,
    store: context.store,
    factsFor: context.factsFor,
    peek: (key) => context.store.get(key),
    has: (key) => context.store.has(key),
    onDrop: (key, stamp) => tally(key, stamp, DROPPED),
    bindingOf,
    clock,
    owner: kernel.owner,
    // The kernel's seeded rng when it has one; else the host's, read at
    // each draw (as 1.35 does).
    random: rng ?? (() => Math.random()),
    emit: emitRun,
    // Read at the first batched requirement: a resolver registered later
    // installs batch() then (B6-5).
    batch_: (host) => context.batch_?.(host),
    onComplete(run, req) {
      emitRun("resolver.complete", () => ({
        resolver: run.resolver_,
        req,
        duration: clock.now() - run.startedAt_,
      }));
      emitRun("requirement.met", () => ({
        req,
        resolver: run.resolver_,
      }));
      (kernel.features as { errors?: ErrorsFeature }).errors?.clear_(
        run.resolver_,
      );
      redo.delete(req.id);
      later.delete(req.id);
      constraints.markResolved(req);
      if (!previous.has(req.id)) {
        // A satisfied or detached run: its requirement left the set
        // already, so if it is asked again it must resolve again. Its
        // `after` dependents are asked again when it leaves flight (1.35).
        constraints.forget(req.id);
      }
    },
    onError(run, req, error) {
      // 1.35 passes the requirement as the error's context. Under "throw"
      // this throws, so nothing below runs (no hook, no module hook).
      const strategy = reportError(
        "resolver",
        run.resolver_,
        error,
        req,
        run.satisfied_,
      );
      emitRun("resolver.error", () => ({
        resolver: run.resolver_,
        req,
        error,
      }));
      if (strategy === "disable") {
        constraints.disable(req.fromConstraint);
      }
      if (strategy === "retry") {
        // 1.35: the next diff sees it as added, and the pass this asks for
        // runs while the run is in flight, so it drops the dispatch.
        previous.delete(req.id);
        schedule();
        // Quirk (a): the requeue applies once the run is out of flight, so
        // the pass after its end re-dispatches it, if it is still raised.
        // A detached run is not the requirement's run any more: as in 1.35,
        // that pass is a plain raise, and nothing is requeued (fuzz case
        // 13/56: a fresh batch went on, then a second re-dispatch).
        const times = (redo.get(req.id) ?? 0) + 1;
        if (times <= 4 && !resolvers.detached_.has(run)) {
          redo.set(req.id, times);
          if (times < 4) {
            requeued.add(req.id);
          } else if (isDevelopment) {
            console.warn(
              `[Directive] resolver "${run.resolver_}" failed 3 retries in a row; it will run again when its requirement is raised anew.`,
            );
          }
        }
      }
      // The module's own hook: an observer, after the engine has acted. A
      // throwing hook is isolated and logged with the module's id (1.35).
      const owner =
        (module as { owners_?: Record<string, ModuleDefinition> }).owners_?.[
          run.resolver_
        ] ?? module;
      const hook = (
        owner.hooks as
          | { onResolverError?: (e: Error, r: unknown, c: object) => void }
          | undefined
      )?.onResolverError;
      if (hook) {
        try {
          hook(error, req.requirement, { facts: context.facts });
        } catch (hookError) {
          console.error(
            `[Directive] onResolverError hook for module "${owner.id}" threw:`,
            hookError,
          );
        }
      }
    },
    onEnd(run) {
      // 1.35's onResolutionComplete. A pass asked for while one is open is
      // dropped when its microtask finds the pass still open, as in 1.35.
      settled();
      if (needsPass(run)) {
        schedule();
      }
    },
    onRequeue: (id) => requeued.add(id),
  });

  /**
   * As 1.35: a satisfied run's finish changes nothing a pass acts on, unless
   * it left a requeue or a dirty constraint behind.
   */
  const needsPass = (run: Run) =>
    !run.satisfied_ ||
    requeued.size > 0 ||
    constraints.hasDirty() ||
    resolvers.queued_();

  // --- writer stamps (RFC row 1) -------------------------------------------
  // key → who changed it: one stamp, or several once a second writer comes.
  // Double buffered: `open` takes the writes since this pass began,
  // `closed` holds the window the pass keys came from. A write allocates
  // nothing unless a second writer changes the same key in one window.
  let open = new Map<string, number | number[]>();
  let closed = new Map<string, number | number[]>();
  // --- bound keys: counted (RFC-0003 with RFC row 1) ----------------------
  // 1.35 counts a run's write to a bound key as its own even when the
  // binding drops it, and compares counts: the removed runs' writes to a key
  // must number its changes. So a key the runs changed nothing of, but that
  // one of them tried to change after another writer did, is still theirs.
  // Only a bound key can drop a write, so only bound keys are counted, per
  // writer: flat `[stamp, changes, dropped]` triples, double buffered like
  // the stamps. Every other key is answered by the stamps alone.
  const boundKeys = bindings
    ? new Set(
        Object.values(constraintDefs).flatMap((def) => def?.abortOn ?? []),
      )
    : null;
  let openTally = new Map<string, number[]>();
  let closedTally = new Map<string, number[]>();
  const tally = (key: string, stamp: number, slot: 1 | 2) => {
    const counts = openTally.get(key);
    if (counts === undefined) {
      openTally.set(key, [stamp, slot === CHANGED ? 1 : 0, slot - 1]);

      return;
    }
    for (let i = 0; i < counts.length; i += 3) {
      if (counts[i] === stamp) {
        counts[i + slot]!++;

        return;
      }
    }
    counts.push(stamp, slot === CHANGED ? 1 : 0, slot - 1);
  };
  if (Object.keys(resolverDefs).length) {
    context.writers.record = (key, stamp) => {
      // As 1.35: a write counts only while a run is in flight (or detached
      // and still going). One made with none (a plugin writing before the
      // first run starts) is nobody's.
      if (!resolvers.inflight.size && !resolvers.detached_.size) {
        return;
      }
      if (boundKeys?.has(key)) {
        tally(key, stamp, CHANGED);
      }
      const by = open.get(key);
      if (by === undefined) {
        open.set(key, stamp);
      } else if (typeof by === "number") {
        if (by !== stamp) {
          open.set(key, [by, stamp]);
        }
      } else if (!by.includes(stamp)) {
        by.push(stamp);
      }
    };
  }
  /** Every write to `key` in the closed window came from one of `joint`. */
  const ownedBy = (key: string, joint: ReadonlySet<number>) => {
    const counts = closedTally.get(key);
    if (counts !== undefined) {
      // 1.35's count test: the joint runs' changes plus their dropped writes
      // equal all its changes, so the drops make up for the other writers'.
      let others = 0;
      let dropped = 0;
      for (let i = 0; i < counts.length; i += 3) {
        if (joint.has(counts[i]!)) {
          dropped += counts[i + DROPPED]!;
        } else {
          others += counts[i + CHANGED]!;
        }
      }

      return others === dropped;
    }
    const by = closed.get(key);
    if (by === undefined) {
      // Changed while no run was in flight: uncounted, as in 1.35, so it
      // does not count against the runs.
      return true;
    }
    if (typeof by === "number") {
      return joint.has(by);
    }

    return by.every((stamp) => joint.has(stamp));
  };
  /**
   * 1.35's satisfiedByOwnWrite: `run` wrote this pass, and every change this
   * pass to what its constraint read, directly or through derivations
   * (followed to their facts), came from `joint`, the runs whose
   * requirements were removed in this pass. Anything else that touched what
   * the constraint reads makes it an ordinary retraction, canceled.
   */
  function satisfied(
    req: RequirementWithId,
    run: Run,
    passKeys: ReadonlySet<string>,
    joint: ReadonlySet<number>,
  ): boolean {
    const read = constraints.depsOf(req.fromConstraint);
    if (!read || !joint.has(run.stamp_)) {
      return false;
    }
    let changed = 0;
    const seen = new Set<string>();
    const owned = (deps: Iterable<string>): boolean => {
      for (const dep of deps) {
        if (dep.startsWith(DERIVATION_DEP_PREFIX)) {
          if (!seen.has(dep)) {
            seen.add(dep);
            const inner = context.derivationDeps(dep.slice(1));
            if (inner && !owned(inner)) {
              return false;
            }
          }
          continue;
        }
        if (passKeys.has(dep)) {
          changed++;
          if (!ownedBy(dep, joint)) {
            return false;
          }
        }
      }

      return true;
    };

    return owned(read) && changed > 0;
  }
  /** The run in flight for `id`: until it leaves, even once it reported. */
  const runFor = (id: string) => resolvers.inflight.get(id);
  /** As 1.35's pass result sees flight: a single run, never a batch. */
  const solo = (id: string) => {
    const run = runFor(id);

    return run?.reqs_ ? undefined : run;
  };
  /** Retract each removed requirement: satisfied runs go on, others cancel. */
  function retract(removed: RequirementWithId[], passKeys: Set<string>) {
    // The runs whose requirements disappeared and that wrote this pass own
    // the pass's changes jointly (keyed siblings writing one fact).
    const joint = new Set<number>();
    if (closed.size || closedTally.size) {
      for (const req of removed) {
        const run = runFor(req.id);
        if (run && wrote(run.stamp_)) {
          joint.add(run.stamp_);
        }
      }
    }
    for (const req of removed) {
      // Looked up first, as 1.35 does: it may report a disabled binding.
      const bound = bindingOf(req);
      const run = runFor(req.id);
      if (run && joint.size && satisfied(req, run, passKeys, joint)) {
        // Its own write made the requirement go away: not canceled. It
        // stays in flight (stop aborts it, settle waits), is not retried,
        // and is superseded if the requirement comes back. One that has
        // reported its outcome already is only marked.
        run.satisfied_ = true;
      } else if (bound) {
        // RFC-0003: not aborted, so its data writes land (the binding still
        // drops a clobbered key); out of flight, so the requirement can be
        // dispatched again.
        resolvers.detach_(req.id);
      } else {
        resolvers.abort(req.id);
      }
      constraints.forget(req.id);
      redo.delete(req.id);
      later.delete(req.id);
    }
  }
  /** `stamp` changed some key in the closed window, or tried to (dropped). */
  const wrote = (stamp: number) => {
    for (const by of closed.values()) {
      if (by === stamp || (typeof by !== "number" && by.includes(stamp))) {
        return true;
      }
    }
    for (const counts of closedTally.values()) {
      for (let i = 0; i < counts.length; i += 3) {
        if (counts[i] === stamp && counts[i + DROPPED]! > 0) {
          return true;
        }
      }
    }

    return false;
  };

  const feature: ReconcileFeature = {
    /**
     * L8 (1.35 engine.ts:1966–1990): a navigation restored state that was
     * reconciled when it was taken, so the full evaluation's requirements
     * become the baseline, and nothing dispatches for them. A constraint
     * that reads a key written in the same pass was evaluated against that
     * write, so it stays out of the baseline and diffs as added.
     */
    rebase_(restored, passKeys) {
      previous = new Map();
      for (const req of restored) {
        const deps =
          passKeys.size && req.fromConstraint
            ? constraints.depsOf(req.fromConstraint)
            : undefined;
        if (
          !(deps && [...deps].some((key) => passKeys.has(key))) &&
          !previous.has(req.id)
        ) {
          previous.set(req.id, req);
        }
      }

      return passKeys.size ? constraints.evaluate(passKeys) : restored;
    },
    begin_() {
      const done = closed;
      closed = open;
      done.clear();
      open = done;
      if (boundKeys !== null) {
        const counted = closedTally;
        closedTally = openTally;
        counted.clear();
        openTally = counted;
      }
    },
    // After a navigation, the full evaluation (rebase_ takes it from there).
    evaluate_: (passKeys, nav) =>
      nav
        ? constraints.evaluate()
        : (constraints.unaffected(passKeys) ?? constraints.evaluate(passKeys)),
    commit_(current, passKeys) {
      if (restart.size && system.isRunning) {
        // Quirk j: the first pass after start() sees each one still wanted
        // as added, so it runs again; one no longer wanted is canceled.
        for (const req of current) {
          if (restart.has(req.id)) {
            previous.delete(req.id);
          }
        }
        restart.clear();
      }
      const quiet = !current.length && !previous.size;
      const next = quiet ? previous : new Map<string, RequirementWithId>();
      const added: RequirementWithId[] = [];
      const removed: RequirementWithId[] = [];
      if (!quiet) {
        for (const req of current) {
          if (!next.has(req.id)) {
            next.set(req.id, req);
          }
          emit("requirement.created", () => ({ req }));
        }
        for (const [id, req] of next) {
          if (!previous.has(id)) {
            added.push(req);
          }
        }
        for (const [id, req] of previous) {
          if (!next.has(id)) {
            removed.push(req);
          }
        }
        // The trace's record of the pass (L9 seam): what it added and
        // removed, and each constraint with a current requirement, with its
        // priority and what it read, all read here after the evaluation, as
        // 1.35 reads them. `flight` is the live in-flight map: the trace reads
        // each added requirement's resolver from it after the dispatch (L9b).
        emit("requirement.diff", () => ({
          added,
          removed,
          flight: resolvers.inflight,
          hit: [...new Set(current.map((req) => req.fromConstraint))].map(
            (id) => ({
              id,
              // I3 (L10): a constraint unregistered since is gone.
              priority: constraints.state_(id)?.priority,
              deps: Array.from(constraints.depsOf(id) ?? [], describeDep),
            }),
          ),
        }));
      }
      if (removed.length) {
        retract(removed, passKeys);
      }
      // One baseline for every run this pass dispatches, read before the
      // first starts: a run's synchronous write to a key a later sibling is
      // bound to is then a clobber for that sibling (1.35). Only the bound
      // keys are read, and nothing at all without a binding.
      let baseline: Map<string, unknown> | undefined;
      if (bindings) {
        for (const req of added) {
          const keys = bindingOf(req);
          if (keys) {
            baseline ??= new Map();
            for (const key of keys) {
              baseline.set(key, context.store.get(key));
            }
          }
        }
      }
      for (const req of added) {
        if (system.isRunning) {
          // Under "retry", quirk a's count since its last raise (a
          // retraction clears it) marks a re-dispatch, not a raise.
          resolvers.resolve(req, baseline, redo.has(req.id));
        } else {
          // Stopped while this pass waited: left for start() to dispatch.
          next.delete(req.id);
        }
      }
      previous = next;
      // Requeues are applied once the requeuing run is out of flight (RFC
      // row 7): a run still going would drop the dispatch as a duplicate,
      // and the requeue would be lost. Its end schedules the pass that
      // applies it.
      let applied = false;
      for (const id of requeued) {
        if (!resolvers.inflight.has(id)) {
          previous.delete(id);
          applied = requeued.delete(id);
        }
      }
      if (applied) {
        // The next diff sees the requirement as added, if still asked.
        schedule();
      }
      if (constraints.hasDirty()) {
        // A constraint held back by `after` was released (quirk e).
        schedule();
      }
      // Built only when `reconcile.end` is wanted: core calls it straight
      // after this returns, with nothing run in between (B5).
      return () => ({
        // As 1.35: a batch run is in neither list ((as) is for settle()
        // and inspect() only).
        unmet: current.filter((r) => !solo(r.id)),
        inflight: flight(false),
        completed: [],
        // As 1.35: a canceled run is gone by now, so its resolver is
        // "unknown"; one still listed (satisfied) is named.
        canceled: removed.map((r) => ({
          id: r.id,
          resolverId: solo(r.id)?.resolver_ ?? "unknown",
        })),
      });
    },
    // (as): a running batch is in flight, and one whose end is due; a
    // queued one is pending (1.35).
    busy_: () => resolvers.inflight.size > 0 || resolvers.queued_(true),
    start_: () => constraints.markAllDirty(),
    dirty_: (id) => constraints.markDirty(id),
    observed_: (into) => constraints.observed_(into),
    requeue_(id, max) {
      // A retracted requirement is not requeued; one in flight has a run.
      if (previous.has(id) && !resolvers.inflight.has(id)) {
        const times = (later.get(id) ?? 0) + 1;
        if (times <= max) {
          later.set(id, times);
          requeued.add(id);
        }
      }
    },
    stop_() {
      // A requirement canceled here stays in the set, as in 1.35: inspect()
      // still lists it, and the pass after start() cancels it if it is no
      // longer wanted. Quirk j: that pass runs it again if it still is;
      // 1.35 never runs it again.
      for (const id of resolvers.abortAll_()) {
        restart.add(id);
      }
      // A requeue asked by a run just canceled is not carried into start().
      requeued.clear();
      redo.clear();
      later.clear();
    },
    inspect_: () => ({
      unmet: [...previous.values()],
      inflight: flight(true),
      constraints: constraints.states_().map((state) => {
        const def = constraintDefs[state.id] as ConstraintDef & {
          meta?: unknown;
        };
        // 1.35 lists `abortOn` only when it names a key.
        const abortOn = def.abortOn?.length ? def.abortOn : undefined;

        return {
          id: state.id,
          active: state.lastResult ?? false,
          disabled: constraints.isDisabled(state.id),
          priority: state.priority,
          hitCount: state.hitCount,
          lastActiveAt: state.lastActiveAt,
          meta: def.meta,
          // S6: a data-form `when` is its own spec (filled by L11's compiler).
          ...(constraints.specs_.has(state.id)
            ? { whenSpec: constraints.specs_.get(state.id)![0] }
            : {}),
          ...(abortOn ? { abortOn } : {}),
        };
      }),
      resolvers: Object.fromEntries(
        [...resolvers.inflight].map(([id, run]) => [id, status(run, id)]),
      ),
    }),
    details_(core) {
      const runs = [...resolvers.inflight.values()];
      const all = [...previous.values()];

      return [
        ...(runs.length
          ? [
              `${runs.length} resolvers inflight: ${runs.map((r) => r.resolver_).join(", ")}`,
            ]
          : []),
        ...core,
        ...(all.length
          ? [
              `${all.length} unmet requirements: ${all.map((r) => r.requirement.type).join(", ")}`,
            ]
          : []),
      ];
    },
  };
  kernel.define("reconcile", feature);
  /** What is in flight; `all`: with batch runs ((as), inspect()). */
  const flight = (all: boolean) =>
    [...resolvers.inflight]
      .filter(([, run]) => all || !run.reqs_)
      .map(([id, run]) => ({
        id,
        resolverId: run.resolver_,
        startedAt: run.startedAt_,
      }));
  /** 1.35's ResolverStatus for a run in flight: pending, then running. */
  const status = (run: Run, id: string): Record<string, unknown> =>
    run.attempt_ === 0
      ? {
          state: "pending",
          requirementId: id,
          startedAt: run.startedAt_,
        }
      : {
          state: "running",
          requirementId: id,
          startedAt: run.startedAt_,
          attempt: run.attempt_,
        };
  /** 1.35's explain(): why a requirement in the current set is there. */
  system.explain = (requirementId: string): string | null => {
    const req = previous.get(requirementId);
    if (!req) {
      return null;
    }
    const from = req.fromConstraint;
    const state = constraints.state_(from);
    const run = resolvers.inflight.get(requirementId);
    const relevant: Record<string, unknown> = {};
    const read = constraints.depsOf(from);
    if (read) {
      for (const dep of read) {
        relevant[describeDep(dep)] = dep.startsWith(DERIVATION_DEP_PREFIX)
          ? context.derived[dep.slice(1)]
          : context.store.get(dep);
      }
    } else {
      Object.assign(relevant, context.store.toObject());
    }
    const meta = (constraintDefs[from] as { meta?: Record<string, any> })?.meta;
    const lines = [
      `Requirement "${req.requirement.type}" (id: ${req.id})`,
      `├─ Produced by constraint: ${meta?.label ?? from}`,
      `├─ Constraint priority: ${state?.priority ?? 0}`,
      `├─ Constraint active: ${state?.lastResult ?? "unknown"}`,
      // Outcomes are not kept (1.35 keeps an LRU of them): a requirement
      // not in flight reads "idle".
      `├─ Resolver status: ${run ? status(run, requirementId).state : "idle"}`,
    ];
    if (meta?.description) {
      lines.push(`├─ Description: ${meta.description}`);
    }
    // I3: a data-form `when`'s clauses.
    context.pred_?.print_(lines, constraints.explain_(from));
    const payload = Object.entries(req.requirement)
      .filter(([k]) => k !== "type")
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(", ");
    if (payload) {
      lines.push(`├─ Requirement payload: { ${payload} }`);
    }
    const entries = Object.entries(relevant).slice(0, 10);
    if (entries.length) {
      lines.push("└─ Relevant facts:");
      entries.forEach(([k, v], i) => {
        const text = typeof v === "object" ? JSON.stringify(v) : String(v);
        lines.push(
          `${i === entries.length - 1 ? "   └─" : "   ├─"} ${k} = ${text.slice(0, 50)}${text.length > 50 ? "..." : ""}`,
        );
      });
    }

    return lines.join("\n");
  };
  // L10: the hooks withDynamic's registry calls, after it writes the maps.
  const keyOf = (def: ResolverDef | undefined) => {
    if (def?.key && typeof def.requirement === "string") {
      keys[def.requirement] = keyFn(def.key);
    }
  };
  const constraint = (id: string, full?: unknown) => {
    bindings ||= !!constraintDefs[id]!.abortOn?.length;
    constraints.add_(id, full);
  };
  const resolver = (id: string) => keyOf(resolverDefs[id]);
  context.kinds_.constraint = {
    add_: (id) => constraint(id, constraintDefs[id]!.after?.length),
    // R2: an assign drops the old spec before the new one is normalized.
    replace_(id) {
      constraints.specs_.delete(id);
      constraint(id, 1);
    },
    remove_(id) {
      constraints.remove_(id);
      // 1.35 (engine.ts:2612–2631): a constraint registered again may warn again.
      disabledBinding.delete(`${id}::async-declared`);
      disabledBinding.delete(`${id}::async-promoted`);
    },
    call_: constraints.call_,
    reads_: (key) =>
      Object.keys(constraintDefs).some((id) =>
        constraints.depsOf(id)?.has(key),
      ),
  };
  /** A keyed definition's key function goes (1.35's removeRequirementKey). */
  const unkey = (def: unknown) => {
    const req = (def as ResolverDef | undefined)?.requirement;
    if ((def as ResolverDef | undefined)?.key && typeof req === "string") {
      delete keys[req];
    }
  };
  context.kinds_.resolver = {
    add_: resolver,
    replace_: resolver,
    unkey_: unkey,
    remove_(id, def) {
      unkey(def);
      resolvers.drop_(id);
    },
    waits_: resolvers.waits_,
    retire_: resolvers.retire_,
    // `call` on a resolver is dynamic.ts's own (it needs only the map).
  };

  return constraints;
};
