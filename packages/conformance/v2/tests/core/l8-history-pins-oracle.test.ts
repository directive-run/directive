// Ported from packages/core/src/core/__tests__/l8-history-pins-oracle.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, createSystem, t } from "@directive-run/core";
import { history as historyFeature } from "@directive-run/core/history";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Black-box pins of 1.35's history behaviour that no other test states (the L8
// RFC, "Untested behaviours" U1 to U3, U6, U8 to U12 and U18). Each pins what
// 1.35 does today. Where an approved row changes it (ba, bc, bd, be), the case
// keeps only what both engines share and names the row (the L8 gate, as #339
// did at L6); where a deferred or declined row would (aw, ax, bf), the case
// keeps 1.35's side and names the row. Public API
// only. A fact write is one snapshot once the pass settles, so every write
// below is followed by `settle()`.

beforeEach(() => {
  // Date and class-instance facts, and in-place edits, print development
  // warnings; none of them is under test.
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

class Point {
  constructor(public x: number) {}
}

function counter() {
  return createModule("m", {
    schema: {
      facts: {
        n: t.number(),
        d: t.any(),
        m: t.any(),
        s: t.any(),
        mix: t.any(),
        cls: t.any(),
        late: t.any(),
        email: t.any(),
        obj: t.any(),
      },
      derivations: {},
      events: {},
      requirements: {},
    },
    init: (f: any) => {
      f.n = 0;
      f.email = "a@b.c";
      f.obj = { v: 0 };
    },
  } as never);
}

/** A started system with history, settled: one snapshot (id 1, index 0). */
async function begin(history: unknown = historyFeature()) {
  const system = createSystem({
    module: counter(),
    history,
  } as never) as any;
  system.start();
  await system.settle();

  return system;
}

/** Writes one fact and settles: one snapshot. */
async function write(system: any, key: string, value: unknown) {
  system.facts[key] = value;
  await system.settle();
}

/** `n = 1`, `n = 2`, ... each its own snapshot. */
async function count(system: any, to: number, from = 1) {
  for (let i = from; i <= to; i++) {
    await write(system, "n", i);
  }
}

/** Where history is: the index and the value of `n`. */
/**
 * Whether history is on, asked the same way on both engines: 1.35 answers
 * `history` with null when it is off and 2.0 throws featureMissing (RFC B5
 * row F2, Q10); either way it is off.
 */
function historyIsOn(system: any): boolean {
  try {
    // TODO(directive-2): cannot tell whether this system configures history: in 2.0 reading it throws (1.35 gave null); add `history: history()` to createSystem or probe with hasFeature(system, history)
    return system.history != null;
  } catch {
    return false;
  }
}

function at(system: any) {
  // TODO(directive-2): cannot tell whether this system configures history: in 2.0 reading it throws (1.35 gave null); add `history: history()` to createSystem or probe with hasFeature(system, history)
  return { index: system.history.currentIndex, n: system.facts.n };
}

/** Goes back or forward and settles. */
async function go(system: any, dir: "goBack" | "goForward", steps?: number) {
  // TODO(directive-2): cannot tell whether this system configures history: in 2.0 reading it throws (1.35 gave null); add `history: history()` to createSystem or probe with hasFeature(system, history)
  system.history[dir](steps);
  await system.settle();
}

describe("export and import of a Date, a Map and a Set (U1)", () => {
  async function exported() {
    const a = await begin();
    a.facts.d = new Date(1000);
    a.facts.m = new Map([["k", 1]]);
    a.facts.s = new Set([1]);
    a.facts.n = 1;
    await a.settle();
    const json = a.history.export();
    a.destroy();

    return json;
  }

  it("export writes a Date as an ISO string and a Map and a Set as {}", async () => {
    const data = JSON.parse(await exported());
    const last = data.snapshots[data.snapshots.length - 1].facts;

    expect(last.n).toBe(1);
    expect(last.d).toBe("1970-01-01T00:00:01.000Z");
    expect(last.m).toEqual({});
    expect(last.s).toEqual({});
  });

  it("import writes that string and those empty objects into the facts", async () => {
    const json = await exported();
    const b = await begin();
    b.history.import(json);
    await b.settle();

    expect(b.facts.n).toBe(1);
    expect(typeof b.facts.d).toBe("string");
    expect(b.facts.d).toBe("1970-01-01T00:00:01.000Z");
    expect(b.facts.m instanceof Map).toBe(false);
    expect(b.facts.m).toEqual({});
    expect(b.facts.s instanceof Set).toBe(false);
    expect(b.facts.s).toEqual({});
    b.destroy();
  });
});

describe("what a snapshot keeps of a Date, a function and a class instance (U2)", () => {
  it("a fact mixing a Date with a function is copied through JSON: the Date comes back as a string and the function is gone", async () => {
    const system = await begin();
    system.facts.mix = { when: new Date(1000), cb: () => 1 };
    await system.settle();
    await write(system, "n", 1);
    await go(system, "goBack");

    expect(system.history.currentIndex).toBe(1);
    expect(system.facts.mix).toEqual({ when: "1970-01-01T00:00:01.000Z" });
    expect("cb" in system.facts.mix).toBe(false);
    system.destroy();
  });

  it("a class instance comes back as a plain object when the whole record clones", async () => {
    const system = await begin();
    await write(system, "cls", new Point(4));
    await write(system, "n", 1);
    await go(system, "goBack");

    expect(system.facts.cls).toEqual({ x: 4 });
    expect(system.facts.cls instanceof Point).toBe(false);
    expect(Object.getPrototypeOf(system.facts.cls)).toBe(Object.prototype);
    system.destroy();
  });

  it("a class instance comes back as a plain object in the per-fact tier and in the JSON tier", async () => {
    const system = await begin();
    // `mix` holds a function, so the whole record cannot clone: `cls` clones
    // alone, and `mix` falls to JSON, which also strips the instance in it.
    system.facts.cls = new Point(4);
    system.facts.mix = { cb: () => 1, point: new Point(5) };
    await system.settle();
    await write(system, "n", 1);
    await go(system, "goBack");

    expect(system.facts.cls).toEqual({ x: 4 });
    expect(Object.getPrototypeOf(system.facts.cls)).toBe(Object.prototype);
    expect(system.facts.mix).toEqual({ point: { x: 5 } });
    expect(Object.getPrototypeOf(system.facts.mix.point)).toBe(
      Object.prototype,
    );
    system.destroy();
  });
});

describe("a stored snapshot and a restored fact (U3)", () => {
  // Row (bd): 1.35 restores a value changed through `snapshots` (99), and 2.0
  // freezes the stored snapshot, so the change throws; this keeps what both share.
  it("a snapshot in the snapshots list holds its pass's value, and goTo restores it", async () => {
    const system = await begin();
    await count(system, 2);
    const target = system.history.snapshots[1];
    expect(target.facts.n).toBe(1);

    system.history.goTo(target.id);
    await system.settle();
    expect(system.facts.n).toBe(1);
    expect(system.history.snapshots[1].facts.n).toBe(1);
    system.destroy();
  });

  // Row (bd): an in-place edit of the restored fact edits 1.35's stored
  // snapshot too (42), and leaves 2.0's at 1; this keeps what both share.
  it("a nested value edited in place on a restored fact changes the live fact", async () => {
    const system = await begin();
    await write(system, "obj", { v: 1 });
    await write(system, "obj", { v: 2 });
    await go(system, "goBack");
    expect(system.facts.obj.v).toBe(1);

    system.facts.obj.v = 42;
    await system.settle();

    expect(system.facts.obj.v).toBe(42);
    system.destroy();
  });
});

describe("snapshot ids after an import (U6)", () => {
  /** Four snapshots, ids 1 to 4, index 3: `n` is 0, 1, 2, 3. */
  async function fourSnapshots() {
    const a = await begin();
    await count(a, 3);
    const json = a.history.export();
    a.destroy();

    return json;
  }

  // TODO(directive-2): cannot tell whether this system configures history: in 2.0 reading it throws (1.35 gave null); add `history: history()` to createSystem or probe with hasFeature(system, history)
  const ids = (system: any) => system.history.snapshots.map((s: any) => s.id);

  // Row (ba): the next id repeats an imported one on 1.35 ([1, 2, 3, 4, 2])
  // and follows the highest on 2.0 ([1, 2, 3, 4, 5]); this keeps what both share.
  it("an import into a system whose counter is behind keeps the imported ids, and goTo finds the imported snapshot", async () => {
    const json = await fourSnapshots();
    const b = await begin();
    b.history.import(json);
    await b.settle();
    expect(ids(b)).toEqual([1, 2, 3, 4]);

    await write(b, "n", 9);
    expect(ids(b).slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(ids(b)).toHaveLength(5);

    b.history.goTo(2);
    await b.settle();
    expect(b.history.currentIndex).toBe(1);
    expect(b.facts.n).toBe(1);
    b.destroy();
  });

  it("do not repeat when the system is already past the imported ids", async () => {
    const json = await fourSnapshots();
    const c = await begin();
    await count(c, 5);
    expect(ids(c)).toEqual([1, 2, 3, 4, 5, 6]);

    c.history.import(json);
    await c.settle();
    await write(c, "n", 9);

    expect(ids(c)).toEqual([1, 2, 3, 4, 7]);
    c.destroy();
  });
});

describe("a changeset and goBack(steps) (U8)", () => {
  /**
   * `n` is 0, 1, 2 at indexes 0 to 2; a changeset over indexes 2 to 4 (`n` 3
   * and 4); then, when `after` is set, `n` = 5 at index 5.
   */
  async function withChangeset(after: boolean) {
    const system = await begin();
    await count(system, 2);
    system.history.beginChangeset("c");
    await count(system, 4, 3);
    system.history.endChangeset();
    if (after) {
      await write(system, "n", 5);
    }

    return system;
  }

  // Row (be): goBack(2) from inside lands on the start on 1.35 (index 2, the
  // second step dropped) and one snapshot before it on 2.0 (index 1); this
  // keeps what both share, one step.
  it("(a) goBack from inside a changeset lands on its start", async () => {
    const system = await withChangeset(false);
    expect(at(system)).toEqual({ index: 4, n: 4 });

    await go(system, "goBack");

    expect(at(system)).toEqual({ index: 2, n: 2 });
    system.destroy();
  });

  // Row (be): goBack(2) from index 5 stops inside the changeset on 1.35
  // (index 3) and crosses it to its start on 2.0 (index 2); this keeps what
  // both share, one step.
  it("(b) goBack from outside a changeset moves one snapshot, onto its end", async () => {
    const system = await withChangeset(true);
    expect(at(system)).toEqual({ index: 5, n: 5 });

    await go(system, "goBack");

    expect(at(system)).toEqual({ index: 4, n: 4 });
    system.destroy();
  });

  describe("(c) at a changeset's start", () => {
    /**
     * `n` = 1 at index 1; changeset A over 1 to 3; `n` = 4 and 5 at indexes 4
     * and 5; changeset B over 5 to 7. goBack from index 7 lands on B's
     * start, index 5.
     */
    async function twoChangesets() {
      const system = await begin();
      await write(system, "n", 1);
      system.history.beginChangeset("A");
      await count(system, 3, 2);
      system.history.endChangeset();
      await count(system, 5, 4);
      system.history.beginChangeset("B");
      await count(system, 7, 6);
      system.history.endChangeset();
      await go(system, "goBack");
      expect(at(system)).toEqual({ index: 5, n: 5 });

      return system;
    }

    it("goBack(steps) jumps to the start of an earlier changeset whose end is within steps", async () => {
      const system = await twoChangesets();

      await go(system, "goBack", 2);

      expect(at(system)).toEqual({ index: 1, n: 1 });
      system.destroy();
    });

    it("goBack(steps) moves steps snapshots when no earlier changeset ends within them", async () => {
      const system = await twoChangesets();

      await go(system, "goBack", 1);

      expect(at(system)).toEqual({ index: 4, n: 4 });
      system.destroy();
    });
  });
});

describe("an import with a currentIndex outside the list (U9)", () => {
  // Row (bc): 1.35 accepts the import (index 99, and a goBack to 98 restores
  // nothing), and 2.0 fails it ("Failed to import history data", index 2);
  // this keeps what both share.
  it("changes no fact and leaves three snapshots", async () => {
    const system = await begin();
    await count(system, 2);
    const data = JSON.parse(system.history.export());
    data.currentIndex = 99;
    vi.spyOn(console, "error").mockImplementation(() => {});

    system.history.import(JSON.stringify(data));
    await system.settle();

    expect(system.history.snapshots.length).toBe(3);
    expect(system.facts.n).toBe(2);
    system.destroy();
  });
});

describe("going back over a fact the snapshot did not hold (U10)", () => {
  it("leaves a fact set after the snapshot at its current value", async () => {
    const system = await begin();
    await write(system, "n", 1);
    await write(system, "late", "x");
    expect("late" in system.history.snapshots[1].facts).toBe(false);

    await go(system, "goBack");

    expect(system.history.currentIndex).toBe(1);
    expect(system.facts.n).toBe(1);
    expect(system.facts.late).toBe("x");
    system.destroy();
  });

  it("goForward does not delete a fact again: delete n, goBack gives 1, goForward is still 1", async () => {
    const system = await begin();
    await write(system, "n", 1);
    delete system.facts.n;
    system.facts.email = "z";
    await system.settle();
    expect(system.facts.n).toBeUndefined();
    expect(system.history.currentIndex).toBe(2);

    await go(system, "goBack");
    expect(system.facts.n).toBe(1);
    expect(system.facts.email).toBe("a@b.c");

    await go(system, "goForward");
    expect(system.history.currentIndex).toBe(2);
    expect(system.facts.email).toBe("z");
    expect(system.facts.n).toBe(1);
    system.destroy();
  });
});

describe("redactSnapshot and a navigation (U11)", () => {
  it("a navigation writes the redacted value into the live fact", async () => {
    const system = await begin(historyFeature({
      maxSnapshots: 10,
      redactSnapshot: (facts: Record<string, unknown>) => ({
        ...facts,
        email: "[REDACTED]",
      }),
    }));
    await count(system, 2);
    expect(system.facts.email).toBe("a@b.c");
    expect(system.history.snapshots[2].facts.email).toBe("[REDACTED]");

    await go(system, "goBack");

    expect(system.facts.n).toBe(1);
    expect(system.facts.email).toBe("[REDACTED]");
    system.destroy();
  });
});

describe("the members of system.history (U12)", () => {
  it("carries takeSnapshot, restore, refreshLatestSnapshot, isEnabled and isRestoring", async () => {
    const system = await begin();
    const history = system.history;

    expect(typeof history.takeSnapshot).toBe("function");
    expect(typeof history.restore).toBe("function");
    expect(typeof history.refreshLatestSnapshot).toBe("function");
    expect(history.isEnabled).toBe(true);
    expect(history.isRestoring).toBe(false);
    system.destroy();
  });

  it("takeSnapshot takes one snapshot now, with the trigger it is given", async () => {
    const system = await begin();
    expect(system.history.snapshots.map((s: any) => s.id)).toEqual([1]);

    const snapshot = system.history.takeSnapshot("manual");

    expect(snapshot.id).toBe(2);
    expect(snapshot.trigger).toBe("manual");
    expect(snapshot.facts.n).toBe(0);
    expect(system.history.snapshots.map((s: any) => s.id)).toEqual([1, 2]);
    expect(system.history.currentIndex).toBe(1);
    system.destroy();
  });

  // RFC B5 row F2 (Q10): 1.35 answers null here and 2.0 throws
  // featureMissing on the read; this keeps what both share, that history is
  // not available. 2.0's throw is pinned in core-next's b6-history tests.
  it("is not available when history is not asked for", async () => {
    const system = createSystem({ module: counter() } as never) as any;
    system.start();

    expect(historyIsOn(system)).toBe(false);
    system.destroy();
  });
});

describe("pause() inside a changeset (U18)", () => {
  it("records no range when the only write was paused, so goBack moves one snapshot", async () => {
    const system = await begin();
    await write(system, "n", 1);
    system.history.beginChangeset("c");
    system.history.pause();
    await write(system, "n", 2);
    system.history.endChangeset();
    system.history.resume();
    expect(system.history.snapshots.length).toBe(2);

    await go(system, "goBack");

    expect(at(system)).toEqual({ index: 0, n: 0 });
    system.destroy();
  });

  it("a later goBack from two snapshots past it still moves one snapshot, not to the changeset's start", async () => {
    const system = await begin();
    await write(system, "n", 1);
    system.history.beginChangeset("c");
    system.history.pause();
    await write(system, "n", 2);
    system.history.endChangeset();
    system.history.resume();
    await count(system, 4, 3);
    expect(at(system)).toEqual({ index: 3, n: 4 });

    await go(system, "goBack");

    expect(at(system)).toEqual({ index: 2, n: 3 });
    system.destroy();
  });
});

// The L12 principal review (2026-11-27): a 2.0 whose resume() did not clear a
// pause that a navigation had put back took no snapshot again, and no pin
// said so. Row (ay) differs only between the navigation and the resume
// (1.35's navigation clears the pause, 2.0's keeps it); from resume() on
// both engines agree, and this pins that.
describe("resume() after a navigation under a pause", () => {
  it("clears the pause, and each later write takes a snapshot", async () => {
    const system = await begin();
    await count(system, 2);
    system.history.pause();
    system.history.goTo(system.history.snapshots[1].id);
    await system.settle();
    system.history.resume();

    expect(system.history.isPaused).toBe(false);
    expect(at(system)).toEqual({ index: 1, n: 1 });
    expect(system.history.snapshots.length).toBe(3);

    await write(system, "n", 7);
    expect(system.history.isPaused).toBe(false);
    expect(system.history.snapshots.length).toBe(3);
    expect(at(system)).toEqual({ index: 2, n: 7 });

    await write(system, "n", 8);
    await write(system, "n", 9);
    expect(system.history.snapshots.map((s: any) => s.facts.n)).toEqual([
      0, 1, 7, 8, 9,
    ]);
    expect(at(system)).toEqual({ index: 4, n: 9 });
    system.destroy();
  });

  it("the same after goBack and goForward under the pause", async () => {
    for (const dir of ["goBack", "goForward"] as const) {
      const system = await begin();
      await count(system, 2);
      await go(system, "goBack");
      system.history.pause();
      await go(system, dir);
      system.history.resume();
      expect(system.history.isPaused).toBe(false);
      const before = system.history.snapshots.length;
      const index = system.history.currentIndex;

      await write(system, "n", 7);
      await write(system, "n", 8);

      expect(system.history.currentIndex).toBe(index + 2);
      expect(system.history.snapshots.length).toBe(
        dir === "goBack" ? 3 : before + 2,
      );
      expect(system.history.snapshots.at(-1).facts.n).toBe(8);
      system.destroy();
    }
  });
});
