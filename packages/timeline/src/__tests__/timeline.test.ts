import { createModule, createSystem, t } from "@directive-run/core";
import { observe } from "@directive-run/core/observe";
import { flushAsync } from "@directive-run/core/testing";
// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import {
  type ReplayableSystem,
  type SerializedTimeline,
  bisectTimeline,
  clearAllTimelines,
  clearTimeline,
  deserializeTimeline,
  diffTimelines,
  formatTimeline,
  getTimeline,
  recordTimeline,
  replayTimeline,
  serializeTimeline,
  setRegistryCap,
  withTimeline,
} from "../index.js";

interface CounterDeps {
  loadInitial: () => Promise<number>;
}

function buildCounter(deps: CounterDeps) {
  return createModule("counter", {
    schema: {
      facts: {
        count: t.number(),
        status: t.string<"idle" | "loading" | "ready">(),
      },
      events: {
        LOAD: {},
        INC: {},
      },
      requirements: {
        FETCH_INITIAL: {},
      },
    },
    init: (f) => {
      f.count = 0;
      f.status = "idle";
    },
    constraints: {
      load: {
        when: (f) => f.status === "loading",
        require: { type: "FETCH_INITIAL" },
      },
    },
    resolvers: {
      initialLoader: {
        requirement: "FETCH_INITIAL",
        resolve: async (_req, ctx) => {
          ctx.facts.count = await deps.loadInitial();
          ctx.facts.status = "ready";
        },
      },
    },
    events: {
      LOAD: (f) => {
        if (f.status === "idle") f.status = "loading";
      },
      INC: (f) => {
        f.count += 1;
      },
    },
  });
}

describe("@directive-run/timeline", () => {
  afterEach(() => clearAllTimelines());

  it("records system.observe events into a timeline", async () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 7 }),
    });
    recordTimeline(sys, { id: "rec-basic" });

    sys.start();
    sys.events.LOAD();
    await flushAsync();

    const timeline = getTimeline("rec-basic");
    expect(timeline).toBeDefined();
    expect(timeline!.frames.length).toBeGreaterThan(0);

    const kinds = timeline!.frames.map((f) => f.event.type);
    // We should see at least: system.start, fact.change(s), resolver.start,
    // resolver.complete somewhere in the chain.
    expect(kinds).toContain("system.start");
    expect(kinds).toContain("fact.change");
    expect(kinds).toContain("resolver.start");
    expect(kinds).toContain("resolver.complete");

    sys.destroy();
  });

  it("captures fact.change with prev/next values", async () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 42 }),
    });
    recordTimeline(sys, { id: "fact-prev-next" });

    sys.start();
    sys.events.LOAD();
    await flushAsync();

    const timeline = getTimeline("fact-prev-next")!;
    const factChanges = timeline.frames
      .filter((f) => f.event.type === "fact.change")
      .map(
        (f) =>
          f.event as {
            type: "fact.change";
            key: string;
            prev: unknown;
            next: unknown;
          },
      );

    const countChange = factChanges.find(
      (c) => c.key === "count" && c.next === 42,
    );
    expect(countChange).toBeDefined();
    expect(countChange!.prev).toBe(0);

    sys.destroy();
  });

  it("formatTimeline renders a multi-line trace", async () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 1 }),
    });
    const t1 = recordTimeline(sys, { id: "fmt" });

    sys.start();
    sys.events.LOAD();
    await flushAsync();
    sys.events.INC();

    const out = formatTimeline(t1, { color: false });
    expect(out).toContain("Timeline 'fmt'");
    expect(out).toContain("system.start");
    expect(out).toContain("fact.change");
    expect(out).toContain("count");
    // Multi-line:
    expect(out.split("\n").length).toBeGreaterThan(5);

    sys.destroy();
  });

  it("formatTimeline truncates long timelines via maxFrames", async () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 0 }),
    });
    const t1 = recordTimeline(sys, { id: "trunc" });

    sys.start();
    sys.events.LOAD();
    await flushAsync();
    for (let i = 0; i < 50; i++) sys.events.INC();
    await flushAsync();

    const out = formatTimeline(t1, { color: false, maxFrames: 5 });
    expect(out).toContain("more frame");
    expect(out).toContain("elided");

    sys.destroy();
  });

  it("formatTimeline supports include filter", async () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 0 }),
    });
    const t1 = recordTimeline(sys, { id: "filter" });

    sys.start();
    sys.events.LOAD();
    await flushAsync();

    const out = formatTimeline(t1, {
      color: false,
      include: ["fact.change"],
    });
    expect(out).toContain("fact.change");
    expect(out).not.toContain("resolver.start");
    expect(out).not.toContain("system.start");

    sys.destroy();
  });

  it("recording is idempotent — same id replaces previous", async () => {
    const sys1 = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 1 }),
    });
    recordTimeline(sys1, { id: "dup" });
    sys1.start();
    sys1.events.LOAD();
    await flushAsync();
    sys1.destroy();

    const sys2 = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 99 }),
    });
    recordTimeline(sys2, { id: "dup" }); // overwrites
    sys2.start();
    sys2.events.LOAD();
    await flushAsync();

    const timeline = getTimeline("dup")!;
    const lastCount = timeline.frames
      .filter((f) => f.event.type === "fact.change")
      .map((f) => f.event as { key: string; next: unknown })
      .filter((c) => c.key === "count")
      .pop()?.next;
    expect(lastCount).toBe(99);

    sys2.destroy();
  });

  it("clearTimeline drops a timeline + halts further recording", async () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 0 }),
    });
    recordTimeline(sys, { id: "to-clear" });
    sys.start();

    expect(getTimeline("to-clear")).toBeDefined();
    clearTimeline("to-clear");
    expect(getTimeline("to-clear")).toBeUndefined();

    sys.destroy();
  });

  it("withTimeline auto-stops on resolve and on throw", async () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 5 }),
    });

    await withTimeline("with-ok", sys, async () => {
      sys.start();
      sys.events.LOAD();
      await flushAsync();
    });
    expect(getTimeline("with-ok")?.frames.length).toBeGreaterThan(0);

    const sys2 = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 0 }),
    });
    await expect(
      withTimeline("with-throw", sys2, async () => {
        sys2.start();
        throw new Error("oops");
      }),
    ).rejects.toThrow("oops");
    // Recording happened up to the throw; timeline still in registry.
    expect(getTimeline("with-throw")?.frames.length).toBeGreaterThan(0);

    sys.destroy();
    sys2.destroy();
  });

  it("formatTimeline handles undefined input", () => {
    expect(formatTimeline(undefined)).toBe("(no timeline)");
  });

  it("registry evicts oldest entries past the cap", () => {
    setRegistryCap(3);
    try {
      const systems: { destroy: () => void }[] = [];
      for (let i = 0; i < 5; i++) {
        const sys = createSystem({
          observe: observe(),
          module: buildCounter({ loadInitial: async () => i }),
        });
        sys.start();
        recordTimeline(sys, { id: `cap-${i}` });
        systems.push(sys);
      }
      // First two should be evicted; last three retained.
      expect(getTimeline("cap-0")).toBeUndefined();
      expect(getTimeline("cap-1")).toBeUndefined();
      expect(getTimeline("cap-2")).toBeDefined();
      expect(getTimeline("cap-3")).toBeDefined();
      expect(getTimeline("cap-4")).toBeDefined();
      systems.forEach((s) => s.destroy());
    } finally {
      setRegistryCap(500);
    }
  });

  it("setRegistryCap rejects invalid values", () => {
    expect(() => setRegistryCap(0)).toThrow();
    expect(() => setRegistryCap(-1)).toThrow();
    expect(() => setRegistryCap(Number.NaN)).toThrow();
    expect(() => setRegistryCap(Number.POSITIVE_INFINITY)).toThrow();
  });

  it("serialize/deserialize round-trips via JSON", () => {
    const sys = createSystem({
      observe: observe(),
      module: buildCounter({ loadInitial: async () => 7 }),
    });
    const t1 = recordTimeline(sys, { id: "serialize-rt" });
    sys.start();
    sys.events.LOAD();
    // Don't await flush — keep this sync to avoid timing nondeterminism.
    sys.events.INC();
    sys.events.INC();

    const serialized = serializeTimeline(t1);
    const json = JSON.stringify(serialized);
    const parsed = deserializeTimeline(JSON.parse(json));
    expect(parsed.version).toBe(1);
    expect(parsed.id).toBe("serialize-rt");
    expect(parsed.startedAtMs).toBe(t1.startedAtMs);
    expect(parsed.frames.length).toBe(t1.frames.length);
    sys.destroy();
  });

  it("deserialize rejects invalid input", () => {
    expect(() => deserializeTimeline(null)).toThrow(/expected object/);
    expect(() =>
      deserializeTimeline({ version: 99, id: "x", startedAtMs: 0, frames: [] }),
    ).toThrow(/unsupported version/);
    expect(() =>
      deserializeTimeline({ version: 1, id: 123, startedAtMs: 0, frames: [] }),
    ).toThrow(/id must be a string/);
    expect(() =>
      deserializeTimeline({
        version: 1,
        id: "x",
        startedAtMs: 0,
        frames: "no",
      }),
    ).toThrow(/frames must be an array/);
  });

  it("replayTimeline re-dispatches recorded MUTATE-shaped fact changes", async () => {
    // Build a synthetic timeline frame stream that looks like what
    // @directive-run/mutator would emit: a fact.change on
    // pendingMutation transitioning null → { kind, payload, status:
    // 'pending', error: null }.
    const synthetic = {
      version: 1 as const,
      id: "synthetic-replay",
      startedAtMs: 0,
      frames: [
        {
          ts: 1,
          event: {
            type: "fact.change" as const,
            key: "pendingMutation",
            prev: null,
            next: {
              kind: "increment",
              payload: { by: 5 },
              status: "pending",
              error: null,
            },
          },
        },
      ],
    };

    const dispatched: Array<{ type: string; [key: string]: unknown }> = [];
    const stubSystem = {
      dispatch: (e: { type: string; [key: string]: unknown }) => {
        dispatched.push(e);
      },
    };

    await replayTimeline(synthetic, stubSystem);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.type).toBe("MUTATE");
    expect(dispatched[0]?.kind).toBe("increment");
    expect(dispatched[0]?.payload).toEqual({ by: 5 });
  });

  it("replayTimeline skips non-dispatchable frames by default", async () => {
    const synthetic = {
      version: 1 as const,
      id: "synthetic-skip",
      startedAtMs: 0,
      frames: [
        // system.start has no dispatch surface — should skip
        { ts: 0, event: { type: "system.start" as const } },
        // reconcile.start — internal lifecycle, skip
        { ts: 1, event: { type: "reconcile.start" as const } },
        // resolver.complete — caused by, not dispatched
        {
          ts: 2,
          event: {
            type: "resolver.complete" as const,
            resolver: "x",
            requirementId: "r1",
            duration: 5,
          },
        },
      ],
    };

    const dispatched: unknown[] = [];
    await replayTimeline(synthetic, { dispatch: (e) => dispatched.push(e) });
    expect(dispatched).toHaveLength(0);
  });

  it("hostile timeline with own __proto__/constructor/prototype keys does not propagate them into the dispatch", async () => {
    // Hostile timeline JSON that includes attacker-controlled own
    // properties on `next`. These MUST be stripped
    // before the spread-into-dispatch — otherwise downstream user code
    // doing Object.assign(target, event) inherits the malicious keys.
    const hostile = {
      version: 1 as const,
      id: "hostile",
      startedAtMs: 0,
      frames: [
        {
          ts: 1,
          event: {
            type: "fact.change" as const,
            key: "pendingMutation",
            prev: null,
            next: {
              kind: "increment",
              payload: { by: 1 },
              status: "pending",
              error: null,
              __proto__: { polluted: true },
              constructor: { polluted: true },
              prototype: { polluted: true },
            },
          },
        },
      ],
    };

    const dispatched: Array<{ type: string; [key: string]: unknown }> = [];
    await replayTimeline(hostile, {
      dispatch: (e) => dispatched.push(e),
    });
    expect(dispatched).toHaveLength(1);
    const ev = dispatched[0]!;
    expect(ev.type).toBe("MUTATE");
    expect(ev.kind).toBe("increment");
    // Stripped: hostile keys MUST NOT survive into the dispatched event.
    expect(Object.prototype.hasOwnProperty.call(ev, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(ev, "constructor")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(ev, "prototype")).toBe(false);
  });

  it("replayTimeline { dispatchable: false } walks every frame", async () => {
    const synthetic = {
      version: 1 as const,
      id: "synthetic-walk",
      startedAtMs: 0,
      frames: [
        { ts: 0, event: { type: "system.start" as const } },
        {
          ts: 1,
          event: {
            type: "fact.change" as const,
            key: "pendingMutation",
            prev: null,
            next: {
              kind: "x",
              payload: {},
              status: "pending",
              error: null,
            },
          },
        },
      ],
    };

    const dispatched: unknown[] = [];
    await replayTimeline(
      synthetic,
      { dispatch: (e) => dispatched.push(e) },
      { dispatchable: false },
    );
    // Even with dispatchable: false, system.start has no
    // reconstructed dispatch payload (returns null), so only the
    // pendingMutation frame produces a dispatch.
    expect(dispatched).toHaveLength(1);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// bisectTimeline
// ────────────────────────────────────────────────────────────────────────────

/**
 * Build a synthetic timeline with N MUTATE-shaped frames each carrying
 * `{ kind: 'inc', payload: { by: 1 } }`. Index 0..N-1 in the resulting
 * frames array maps 1:1 to the mutator dispatch ordering.
 */
function makeIncTimeline(N: number, idSuffix = ""): SerializedTimeline {
  return {
    version: 1,
    id: `bisect-fixture-${N}${idSuffix}`,
    startedAtMs: 0,
    frames: Array.from({ length: N }, (_, i) => ({
      ts: i + 1,
      event: {
        type: "fact.change" as const,
        key: "pendingMutation",
        prev: null,
        next: {
          kind: "inc",
          payload: { by: 1, seq: i },
          status: "pending",
          error: null,
        },
      },
    })),
  };
}

/**
 * Stub system that counts MUTATE dispatches. Used as the
 * "ReplayableSystem" with synthetic facts the assertion can read.
 */
function makeCountingSystem(): ReplayableSystem & {
  dispatchCount: number;
  facts: { count: number };
} {
  let dispatchCount = 0;
  const sys = {
    dispatchCount: 0,
    facts: { count: 0 },
    dispatch(e: { type: string; [key: string]: unknown }) {
      if (e.type === "MUTATE" && (e as { kind?: unknown }).kind === "inc") {
        dispatchCount++;
        sys.dispatchCount = dispatchCount;
        sys.facts.count = dispatchCount;
      }
    },
  };
  return sys;
}

describe("bisectTimeline", () => {
  it("locates the first failing frame in a 16-frame synthetic timeline", async () => {
    // Threshold: assertion fails as soon as count > 7. 8th increment
    // (frame index 7) is the trigger.
    const tl = makeIncTimeline(16);
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      (sys) => (sys as { facts: { count: number } }).facts.count <= 7,
    );

    expect(result.firstFailingFrameIndex).toBe(7);
    expect(result.firstFailingFrame?.event.type).toBe("fact.change");
    expect(result.noFailureFound).toBe(false);
    expect(result.failsOnEmptyReplay).toBe(false);
    expect(result.nonDeterministic).toBe(false);
    // Determinism gate (2 full replays) + empty probe + log2(16) = 4 search
    // iterations = 7 total.
    expect(result.iterations).toBeLessThanOrEqual(8);
  });

  it("locates frame 0 when the first frame is itself the trigger", async () => {
    const tl = makeIncTimeline(8);
    // Assertion fails the moment ANY increment happens.
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      (sys) => (sys as { facts: { count: number } }).facts.count === 0,
    );
    expect(result.firstFailingFrameIndex).toBe(0);
    expect(result.failsOnEmptyReplay).toBe(false);
  });

  it("reports noFailureFound when the assertion passes for the full timeline", async () => {
    const tl = makeIncTimeline(8);
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      // Always passes.
      () => true,
    );
    expect(result.noFailureFound).toBe(true);
    expect(result.firstFailingFrameIndex).toBeUndefined();
    expect(result.firstFailingFrame).toBeUndefined();
  });

  it("reports failsOnEmptyReplay when the assertion fails everywhere — including the empty prefix", async () => {
    // Oracle that always fails: full replay fails (so we don't hit the
    // noFailureFound branch) AND empty replay fails (so we hit the
    // failsOnEmptyReplay branch). This represents "the bug exists in
    // the system's initial state, not in any specific frame."
    const tl = makeIncTimeline(8);
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      () => false,
    );
    expect(result.failsOnEmptyReplay).toBe(true);
    expect(result.firstFailingFrameIndex).toBeUndefined();
  });

  it("detects non-deterministic oracles and refuses to bisect", async () => {
    const tl = makeIncTimeline(8);
    let oracleCalls = 0;
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      // Flips verdict between full-timeline replays.
      () => {
        oracleCalls++;
        return oracleCalls % 2 === 0;
      },
    );
    expect(result.nonDeterministic).toBe(true);
    expect(result.firstFailingFrameIndex).toBeUndefined();
  });

  it("performs at most 2 + 1 + ceil(log2(N)) replays", async () => {
    // 1024 frames → log2 = 10. With determinism gate (+2) and empty
    // probe (+1), max iterations = 13.
    const tl = makeIncTimeline(1024);
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      (sys) => (sys as { facts: { count: number } }).facts.count <= 511,
    );
    expect(result.firstFailingFrameIndex).toBe(511);
    expect(result.iterations).toBeLessThanOrEqual(13);
  });

  it("uses a fresh system per iteration — leaked state would corrupt the search", async () => {
    // If bisect reused the same system across midpoints, dispatches
    // would accumulate and the verdict at every prefix would be
    // "fail," collapsing the search to the first frame.
    const tl = makeIncTimeline(32);
    const factoryCalls: number[] = [];
    let nextId = 0;
    const result = await bisectTimeline(
      tl,
      () => {
        const id = nextId++;
        factoryCalls.push(id);
        return makeCountingSystem();
      },
      (sys) => (sys as { facts: { count: number } }).facts.count <= 15,
    );
    // 16th increment is the trigger.
    expect(result.firstFailingFrameIndex).toBe(15);
    // Every iteration calls the factory.
    expect(factoryCalls.length).toBe(result.iterations);
  });

  it("supports async factories and async assertions", async () => {
    const tl = makeIncTimeline(16);
    const result = await bisectTimeline(
      tl,
      async () => {
        await Promise.resolve();
        return makeCountingSystem();
      },
      async (sys) => {
        await Promise.resolve();
        return (sys as { facts: { count: number } }).facts.count <= 7;
      },
    );
    expect(result.firstFailingFrameIndex).toBe(7);
  });

  it("can disable determinism check for trusted timelines", async () => {
    const tl = makeIncTimeline(16);
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      (sys) => (sys as { facts: { count: number } }).facts.count <= 3,
      { determinismCheck: false },
    );
    expect(result.firstFailingFrameIndex).toBe(3);
    // Skipping determinism saves one full-timeline replay.
    expect(result.iterations).toBeLessThanOrEqual(7);
  });

  it("handles the trivial 1-frame timeline", async () => {
    const tl = makeIncTimeline(1);
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      (sys) => (sys as { facts: { count: number } }).facts.count === 0,
    );
    expect(result.firstFailingFrameIndex).toBe(0);
  });

  it("BisectResult exposes a `kind` discriminator alongside legacy booleans", async () => {
    // Each of the four outcomes maps to a distinct kind value.
    const tl = makeIncTimeline(8);
    const counting = makeCountingSystem;

    const found = await bisectTimeline(
      tl,
      () => counting(),
      (sys) => (sys as { facts: { count: number } }).facts.count <= 3,
    );
    expect(found.kind).toBe("found");
    expect(found.noFailureFound).toBe(false);
    expect(found.firstFailingFrameIndex).toBe(3);

    const noFailure = await bisectTimeline(
      tl,
      () => counting(),
      () => true,
    );
    expect(noFailure.kind).toBe("no-failure");
    expect(noFailure.noFailureFound).toBe(true);

    const empty = await bisectTimeline(
      tl,
      () => counting(),
      () => false,
    );
    expect(empty.kind).toBe("fails-on-empty");
    expect(empty.failsOnEmptyReplay).toBe(true);

    let calls = 0;
    const nonDet = await bisectTimeline(
      tl,
      () => counting(),
      () => {
        calls++;
        return calls % 2 === 0;
      },
    );
    expect(nonDet.kind).toBe("non-deterministic");
    expect(nonDet.nonDeterministic).toBe(true);
  });

  it("handles a 0-frame timeline as 'no failure to find'", async () => {
    const tl: SerializedTimeline = {
      version: 1,
      id: "empty",
      startedAtMs: 0,
      frames: [],
    };
    const result = await bisectTimeline(
      tl,
      () => makeCountingSystem(),
      // System never sees any dispatch — count stays 0 — assertion
      // passes — full-replay branch returns noFailureFound.
      (sys) => (sys as { facts: { count: number } }).facts.count === 0,
    );
    expect(result.noFailureFound).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// diffTimelines
// ────────────────────────────────────────────────────────────────────────────

/**
 * Build a serialized timeline from a description list. Each item
 * compiles to a single TimelineFrame.
 */
function makeTimeline(
  id: string,
  items: Array<
    | { kind: "constraint"; cid: string }
    | { kind: "mutation"; mut: string }
    | { kind: "resolver-start"; res: string }
    | { kind: "resolver-complete"; res: string; ms?: number }
    | { kind: "resolver-error"; res: string; error: unknown }
    | { kind: "constraint-error"; cid: string; error: unknown }
    | { kind: "system.start" }
  >,
): SerializedTimeline {
  return {
    version: 1,
    id,
    startedAtMs: 0,
    frames: items.map((item, i) => {
      const ts = i + 1;
      switch (item.kind) {
        case "constraint":
          return {
            ts,
            event: {
              type: "constraint.evaluate" as const,
              id: item.cid,
              active: true,
            },
          };
        case "mutation":
          return {
            ts,
            event: {
              type: "fact.change" as const,
              key: "pendingMutation",
              prev: null,
              next: {
                kind: item.mut,
                payload: {},
                status: "pending",
                error: null,
              },
            },
          };
        case "resolver-start":
          return {
            ts,
            event: {
              type: "resolver.start" as const,
              resolver: item.res,
              requirementId: `req-${i}`,
            },
          };
        case "resolver-complete":
          return {
            ts,
            event: {
              type: "resolver.complete" as const,
              resolver: item.res,
              requirementId: `req-${i}`,
              duration: item.ms ?? 1,
            },
          };
        case "resolver-error":
          return {
            ts,
            event: {
              type: "resolver.error" as const,
              resolver: item.res,
              requirementId: `req-${i}`,
              error: item.error,
            },
          };
        case "constraint-error":
          return {
            ts,
            event: {
              type: "constraint.error" as const,
              id: item.cid,
              error: item.error,
            },
          };
        case "system.start":
          return { ts, event: { type: "system.start" as const } };
      }
    }),
  };
}

describe("diffTimelines", () => {
  it("reports identical=true for two byte-equal timelines", () => {
    const a = makeTimeline("a", [
      { kind: "constraint", cid: "loadOnLoading" },
      { kind: "resolver-start", res: "initialLoader" },
      { kind: "resolver-complete", res: "initialLoader", ms: 5 },
    ]);
    const b = makeTimeline("b", [
      { kind: "constraint", cid: "loadOnLoading" },
      { kind: "resolver-start", res: "initialLoader" },
      { kind: "resolver-complete", res: "initialLoader", ms: 5 },
    ]);
    const diff = diffTimelines(a, b);
    expect(diff.identical).toBe(true);
    expect(diff.frameCountDelta).toBe(0);
    expect(diff.constraintFires).toHaveLength(0);
    expect(diff.mutations).toHaveLength(0);
    expect(diff.resolverRuns).toHaveLength(0);
    expect(diff.newErrors).toHaveLength(0);
  });

  it("captures constraint-fire deltas with sign", () => {
    const a = makeTimeline("a", [
      { kind: "constraint", cid: "x" },
      { kind: "constraint", cid: "x" },
    ]);
    const b = makeTimeline("b", [
      { kind: "constraint", cid: "x" },
      { kind: "constraint", cid: "x" },
      { kind: "constraint", cid: "x" },
      { kind: "constraint", cid: "x" },
      { kind: "constraint", cid: "x" },
    ]);
    const diff = diffTimelines(a, b);
    expect(diff.identical).toBe(false);
    expect(diff.constraintFires).toEqual([
      { id: "x", aCount: 2, bCount: 5, delta: 3 },
    ]);
  });

  it("sorts constraintFires by descending |delta|", () => {
    const a = makeTimeline("a", [
      { kind: "constraint", cid: "small" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
    ]);
    const b = makeTimeline("b", [
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "big" },
      { kind: "constraint", cid: "small" },
      { kind: "constraint", cid: "small" },
      { kind: "constraint", cid: "small" },
    ]);
    const diff = diffTimelines(a, b);
    // big: 2 → 9 (delta 7), small: 1 → 3 (delta 2)
    expect(diff.constraintFires.map((c) => c.id)).toEqual(["big", "small"]);
  });

  it("captures mutation-kind deltas", () => {
    const a = makeTimeline("a", [
      { kind: "mutation", mut: "submit" },
      { kind: "mutation", mut: "submit" },
    ]);
    const b = makeTimeline("b", [
      { kind: "mutation", mut: "submit" },
      { kind: "mutation", mut: "submit" },
      { kind: "mutation", mut: "submit" },
      { kind: "mutation", mut: "cancel" },
    ]);
    const diff = diffTimelines(a, b);
    expect(diff.mutations.find((m) => m.id === "submit")).toEqual({
      id: "submit",
      aCount: 2,
      bCount: 3,
      delta: 1,
    });
    expect(diff.mutations.find((m) => m.id === "cancel")).toEqual({
      id: "cancel",
      aCount: 0,
      bCount: 1,
      delta: 1,
    });
  });

  it("rolls up resolver runs by name with three count axes", () => {
    const a = makeTimeline("a", [
      { kind: "resolver-start", res: "loader" },
      { kind: "resolver-complete", res: "loader" },
    ]);
    const b = makeTimeline("b", [
      { kind: "resolver-start", res: "loader" },
      { kind: "resolver-complete", res: "loader" },
      { kind: "resolver-start", res: "loader" },
      { kind: "resolver-error", res: "loader", error: "timeout" },
    ]);
    const diff = diffTimelines(a, b);
    expect(diff.resolverRuns).toHaveLength(1);
    expect(diff.resolverRuns[0]).toEqual({
      resolver: "loader",
      aStarts: 1,
      bStarts: 2,
      aCompletes: 1,
      bCompletes: 1,
      aErrors: 0,
      bErrors: 1,
    });
  });

  it("surfaces newErrors from each side without duplication", () => {
    const a = makeTimeline("a", [
      { kind: "system.start" },
      { kind: "constraint-error", cid: "x", error: "boom-a" },
    ]);
    const b = makeTimeline("b", [
      { kind: "system.start" },
      { kind: "constraint-error", cid: "x", error: "boom-b" },
    ]);
    const diff = diffTimelines(a, b);
    // Both errors are at frame index 1 with kind=constraint.error and id=x,
    // but the error VALUE differs — both surface as "new".
    expect(diff.newErrors).toHaveLength(2);
    expect(diff.newErrors.find((e) => e.side === "a")?.error).toBe("boom-a");
    expect(diff.newErrors.find((e) => e.side === "b")?.error).toBe("boom-b");
  });

  it("ignores non-bucketed frames (system lifecycle, derivations) in count categories", () => {
    const a = makeTimeline("a", [
      { kind: "system.start" },
      { kind: "system.start" },
      { kind: "constraint", cid: "x" },
    ]);
    const b = makeTimeline("b", [
      { kind: "system.start" },
      { kind: "constraint", cid: "x" },
    ]);
    const diff = diffTimelines(a, b);
    // Frame counts differ but constraint counts don't.
    expect(diff.frameCountDelta).toBe(-1);
    expect(diff.constraintFires).toHaveLength(0);
    expect(diff.identical).toBe(false); // frame-count differs
  });

  it("safeStringify-protects unstringifiable error values from crashing the diff", () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;
    const a = makeTimeline("a", [
      { kind: "resolver-error", res: "x", error: circular },
    ]);
    const b = makeTimeline("b", [
      { kind: "resolver-error", res: "x", error: "different" },
    ]);
    // Should not throw on the circular ref.
    expect(() => diffTimelines(a, b)).not.toThrow();
    const diff = diffTimelines(a, b);
    expect(diff.newErrors.length).toBe(2);
  });

  it("exact-equal errors at the same frame index are elided as 'same shape'", () => {
    const a = makeTimeline("a", [
      { kind: "resolver-error", res: "x", error: { code: "E_TIMEOUT" } },
    ]);
    const b = makeTimeline("b", [
      { kind: "resolver-error", res: "x", error: { code: "E_TIMEOUT" } },
    ]);
    const diff = diffTimelines(a, b);
    expect(diff.newErrors).toHaveLength(0);
  });

  it("handles two empty timelines as identical", () => {
    const a = makeTimeline("a", []);
    const b = makeTimeline("b", []);
    const diff = diffTimelines(a, b);
    expect(diff.identical).toBe(true);
    expect(diff.frameCountDelta).toBe(0);
  });

  it("same logical error at different frame indices is NOT reported as new on both sides", () => {
    // The original errorKey included frameIndex, which meant any
    // unrelated count delta earlier in the timeline shifted the
    // error's index and made the SAME logical error look like two
    // distinct "a-only" + "b-only" entries. Post-fix, the key drops
    // frameIndex — only structural shape (kind, id, errorJson) keys
    // the identity.
    const a = makeTimeline("a", [
      { kind: "resolver-error", res: "loader", error: "boom" },
    ]);
    const b = makeTimeline("b", [
      // Two extra constraint fires shift the error's frameIndex from 0 to 2.
      { kind: "constraint", cid: "x" },
      { kind: "constraint", cid: "x" },
      { kind: "resolver-error", res: "loader", error: "boom" },
    ]);
    const diff = diffTimelines(a, b);
    // The constraint-fire delta IS surfaced.
    expect(diff.constraintFires).toHaveLength(1);
    // But the resolver error is the SAME on both sides — should be
    // elided despite the index shift.
    expect(diff.newErrors).toHaveLength(0);
  });
});
