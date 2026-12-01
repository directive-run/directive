// The L13 gate's run 3 (GATE-13.md): two new shapes of approved rows, each
// signed in its narrowest form on the owner's instruction.
//
// Row (bx)'s knock-on ("Yes, widen (bx) to its knock-on effects
// (Recommended)", 2026-11-22; deep seeds 1 and 2): with a watch that
// includes facts, 2.0 computes a derivation registered after the watch at
// the next fact write, and 1.35 at its next read, one, two or three steps
// later. The `beforeRead` entries cover that compute only where the two
// records are equal as compared, 1.35's is its next compute of that
// derivation, and no other record of it differs between them.
//
// Row (be) ("Approve all as recommended (Recommended)", 2026-11-10; deep
// seed 24301): a `back` from past a closed changeset lands inside it on
// 1.35 and on its start on 2.0. The `acrossChangeset` entry covers the
// restore's batch only where 2.0's restore leaves the facts it held when
// the changeset began.
import { describe, expect, it } from "vitest";
import { compareContract } from "../compare.js";
import type { Json } from "../normalize.js";
import type { TraceEntry } from "../record.js";
import {
  type Divergence,
  FUZZ_SCENARIO,
  explain,
  fileMoves,
  markAcrossChangeset,
  readDivergences,
  stepOps,
} from "../scenario.js";

const ALL = readDivergences();
const BX_IDS = [
  "l13-fuzz-bx-hook-onDerivationCompute-moved-before-read",
  "l13-fuzz-bx-observe-derivation-compute-moved-before-read",
];
const BE_ID = "l13-fuzz-be-hook-onFactsBatch-changed-back-across-changeset";
const RUN3 = ALL.filter((d) => [...BX_IDS, BE_ID].includes(d.id));
const BX = RUN3.filter((d) => BX_IDS.includes(d.id));
const BE = RUN3.filter((d) => d.id === BE_ID);
/** Every row (bx) and row (be) entry, the older ones among them. */
const ROWS = ALL.filter((d) => ["row-bx", "row-be"].includes(d.group ?? ""));

const run = (i: number, label: Json, records: TraceEntry[]): TraceEntry[] => [
  {
    k: "step",
    i,
    step: {
      op: "run",
      label: typeof label === "string" ? label : JSON.stringify(label),
    },
  } as TraceEntry,
  ...records,
  { k: "async", i } as TraceEntry,
];

/** What 2.0's records leave unexplained against 1.35's, by `entries`. */
const left = (
  reference: TraceEntry[],
  candidate: TraceEntry[],
  entries: Divergence[],
  triggers: string[],
) => {
  const steps = stepOps(reference);
  const diffs = fileMoves(
    FUZZ_SCENARIO,
    markAcrossChangeset(
      compareContract(reference, candidate, "v2"),
      reference,
      candidate,
    ),
    entries,
    triggers,
    steps,
    reference,
  );

  return explain(FUZZ_SCENARIO, diffs, entries, triggers, steps)
    .unexplained.map((d) => `${d.op} ${d.stream} ${d.kind} ${d.step}`)
    .sort();
};

describe("the run-3 entries are signed on the owner's instruction", () => {
  it("three entries, each quoting its row's approval", () => {
    expect(RUN3.map((d) => d.id).sort()).toEqual([...BX_IDS, BE_ID].sort());
    for (const d of BX) {
      expect(d.reason).toContain("the L13 gate's run 3");
      expect(d.reason).toContain(
        '"Yes, widen (bx) to its knock-on effects (Recommended)" (2026-11-22)',
      );
      expect(d.reason).toContain(
        '"I approve you for to do everything" (2026-11-15)',
      );
      expect(d).toMatchObject({
        op: "moved",
        beforeRead: true,
        when: ["watchIncludesFacts"],
        group: "row-bx",
        approvedBy: "Jason Comes",
      });
      expect(d.by).toBeUndefined();
    }
    for (const d of BE) {
      expect(d.reason).toContain("The L13 gate's run 3");
      expect(d.reason).toContain(
        '"Approve all as recommended (Recommended)", 2026-11-10',
      );
      expect(d).toMatchObject({
        op: "changed",
        during: "back",
        acrossChangeset: true,
        ends: true,
        when: ["changesetSteps"],
        group: "row-be",
        approvedBy: "Jason Comes",
      });
    }
  });

  it("the L12 and L10 entries they stand beside are as they were signed", () => {
    const by = (id: string) => ALL.find((d) => d.id === id);
    for (const id of [
      "l12-fuzz-bx-hook-onDerivationCompute-moved",
      "l12-fuzz-bx-observe-derivation-compute-moved",
    ]) {
      expect(by(id)).toMatchObject({ op: "moved", by: -1, date: "2026-11-22" });
      expect(by(id)?.beforeRead).toBeUndefined();
      expect(JSON.stringify(by(id)?.bound)).toContain("snapshotDerivation");
    }
    expect(by("l10-fuzz-be-hook-onFactsBatch-changed-back")).toMatchObject({
      date: "2026-11-17",
      during: "back",
      ends: true,
    });
    expect(
      by("l10-fuzz-be-hook-onFactsBatch-changed-back")?.acrossChangeset,
    ).toBeUndefined();
  });
});

describe("row (bx)'s knock-on: a compute moved earlier, before 1.35's next read", () => {
  const ON = ["watchIncludesFacts"];
  const compute = (
    id = "h0",
    value: Json = 2,
    deps: Json = ["g0"],
  ): TraceEntry[] =>
    [
      { k: "hook", hook: "onDerivationCompute", args: [id, value, deps] },
      { k: "observe", event: { id, type: "derivation.compute", value } },
    ] as TraceEntry[];
  const invalidate = (id = "h0") =>
    ({ k: "hook", hook: "onDerivationInvalidate", args: [id] }) as TraceEntry;
  /** Steps 4 to 4 + n: `at` maps a step to its records. */
  const steps = (n: number, at: Record<number, TraceEntry[]>) =>
    Array.from({ length: n }, (_, k) =>
      run(4 + k, `step ${4 + k}`, at[4 + k] ?? []),
    ).flat();
  const four = (early: number, late: number) =>
    [
      `extra hook onDerivationCompute ${early}`,
      `extra observe derivation.compute ${early}`,
      `missing hook onDerivationCompute ${late}`,
      `missing observe derivation.compute ${late}`,
    ].sort();

  it("control: two and three steps earlier are excused (deep seed 1's shape)", () => {
    expect(
      left(steps(3, { 6: compute() }), steps(3, { 4: compute() }), BX, ON),
    ).toEqual([]);
    expect(
      left(steps(4, { 7: compute() }), steps(4, { 4: compute() }), BX, ON),
    ).toEqual([]);
  });

  it("control: a define step's z1, one step earlier (deep seed 2's shape)", () => {
    const z = compute("z1", -4, ["f0"]);
    expect(left(steps(2, { 5: z }), steps(2, { 4: z }), BX, ON)).toEqual([]);
    // The L12 entries do not take it: z1 is outside their class.
    const l12 = ROWS.filter((d) => !BX_IDS.includes(d.id));
    expect(left(steps(2, { 5: z }), steps(2, { 4: z }), l12, ON)).toEqual(
      four(4, 5),
    );
  });

  it("a one-step move of h0 stays the L12 entries': they file it first", () => {
    const diffs = fileMoves(
      FUZZ_SCENARIO,
      compareContract(
        steps(2, { 5: compute() }),
        steps(2, { 4: compute() }),
        "v2",
      ),
      ROWS,
      ON,
      undefined,
      steps(2, { 5: compute() }),
    );
    expect(diffs.map((d) => [d.op, d.by, d.beforeRead])).toEqual([
      ["moved", -1, undefined],
      ["moved", -1, undefined],
    ]);
    expect(explain(FUZZ_SCENARIO, diffs, ROWS, ON).used.sort()).toEqual([
      "l12-fuzz-bx-hook-onDerivationCompute-moved",
      "l12-fuzz-bx-observe-derivation-compute-moved",
    ]);
  });

  it("without a fact-including watch the same move fails", () => {
    for (const triggers of [[], ["distributableWatch"]]) {
      expect(
        left(
          steps(3, { 6: compute() }),
          steps(3, { 4: compute() }),
          BX,
          triggers,
        ),
      ).toEqual(four(4, 6));
    }
  });

  it("with a different value it fails", () => {
    expect(
      left(
        steps(3, { 6: compute("h0", 2) }),
        steps(3, { 4: compute("h0", 3) }),
        BX,
        ON,
      ),
    ).toEqual(four(4, 6));
  });

  it("with different dependencies the hook's record fails", () => {
    expect(
      left(
        steps(3, { 6: compute("h0", 2, ["g0"]) }),
        steps(3, { 4: compute("h0", 2, ["g0", "g1"]) }),
        BX,
        ON,
      ),
    ).toEqual([
      "extra hook onDerivationCompute 4",
      "missing hook onDerivationCompute 6",
    ]);
  });

  it("for a different derivation id it fails", () => {
    expect(
      left(
        steps(3, { 6: compute("z::h0") }),
        steps(3, { 4: compute("h0") }),
        BX,
        ON,
      ),
    ).toEqual(four(4, 6));
    // An id outside the class, the same on both engines.
    expect(
      left(
        steps(3, { 6: compute("zin") }),
        steps(3, { 4: compute("zin") }),
        BX,
        ON,
      ),
    ).toEqual(four(4, 6));
  });

  it("moved later it fails", () => {
    expect(
      left(steps(3, { 4: compute() }), steps(3, { 6: compute() }), BX, ON),
    ).toEqual(
      [
        "extra hook onDerivationCompute 6",
        "extra observe derivation.compute 6",
        "missing hook onDerivationCompute 4",
        "missing observe derivation.compute 4",
      ].sort(),
    );
  });

  it("moved past 1.35's read it fails", () => {
    // 1.35 reads (and computes) h0 in step 5 and again in step 7; 2.0
    // computes in steps 4 and 5. 2.0's step-4 compute is not 1.35's step-7
    // one moved: 1.35's next read after it is step 5's.
    expect(
      left(
        steps(4, { 5: compute(), 7: compute() }),
        steps(4, { 4: compute(), 5: compute() }),
        BX,
        ON,
      ),
    ).toEqual(four(4, 7));
  });

  it("with another difference of that derivation between the two it fails", () => {
    expect(
      left(
        steps(3, { 6: compute() }),
        steps(3, { 4: compute(), 5: [invalidate()] }),
        BX,
        ON,
      ),
    ).toEqual([...four(4, 6), "extra hook onDerivationInvalidate 5"].sort());
    // Another derivation's difference there does not count against it.
    expect(
      left(
        steps(3, { 6: compute() }),
        steps(3, { 4: compute(), 5: [invalidate("d0")] }),
        BX,
        ON,
      ),
    ).toEqual(["extra hook onDerivationInvalidate 5"]);
  });

  it("an extra compute that 1.35 never makes fails", () => {
    expect(left(steps(3, {}), steps(3, { 4: compute() }), BX, ON)).toEqual([
      "extra hook onDerivationCompute 4",
      "extra observe derivation.compute 4",
    ]);
  });
});

describe("row (be): a back across a closed changeset", () => {
  const ON = ["changesetSteps"];
  const batch = (
    origin: string,
    changes: [key: string, prev: Json, value: Json][],
  ) =>
    ({
      k: "hook",
      hook: "onFactsBatch",
      args: [
        changes.map(([key, prev, value]) => ({
          key,
          origin,
          prev,
          type: "set",
          value,
        })),
      ],
    }) as TraceEntry;
  const history = (ids: number[], index: number) =>
    ({
      k: "external",
      data: [
        "history",
        { changes: ids.length, ids, index, length: ids.length, ordered: true },
      ],
    }) as TraceEntry;
  const navigate = (from: number, to: number) =>
    ({ k: "hook", hook: "onHistoryNavigate", args: [from, to] }) as TraceEntry;

  interface Shape {
    /** The op of the opening and closing steps (a changeset: begin, end). */
    open?: Json;
    close?: Json;
    /** The navigating step. */
    nav?: Json;
    /** Where the engine lands, and what its restore writes. */
    to: number;
    restore: [string, Json, Json][];
    /** Snapshots taken after the changeset closed, before the `back`. */
    after?: number;
  }
  /**
   * f0 and f1 start at 0 (snapshot 1, index 0). A changeset over snapshots
   * 1 to 3 writes f0 = 1 and f1 = 4; then `after` more writes of f0 (2,
   * 3, ...), one snapshot each; then the navigation from the last index.
   */
  const trace = ({
    open = { op: "begin" },
    close = { op: "end" },
    nav = { op: "back", steps: 2 },
    to,
    restore,
    after = 1,
  }: Shape): TraceEntry[] => {
    const ids = Array.from({ length: 3 + after }, (_, k) => k + 1);

    return [
      ...run(2, "start", [
        batch("authored", [
          ["f0", { $undefined: true }, 0],
          ["f1", { $undefined: true }, 0],
        ]),
      ]),
      ...run(3, open, [history([1], 0)]),
      ...run(4, "write f0", [batch("authored", [["f0", 0, 1]])]),
      ...run(5, "write f1", [batch("authored", [["f1", 0, 4]])]),
      ...run(6, close, [history([1, 2, 3], 2)]),
      ...Array.from({ length: after }, (_, k) =>
        run(7 + k, `write f0 again ${k}`, [
          batch("authored", [["f0", 1 + k, 2 + k]]),
        ]),
      ).flat(),
      ...run(7 + after, nav, [
        batch("restore", restore),
        navigate(ids.length - 1, to),
        history(ids, to),
      ]),
    ];
  };
  /** 1.35: `back 2` from index 3 lands on index 1, inside (f0 = 1, f1 = 0). */
  const v1: Shape = {
    to: 1,
    restore: [
      ["f0", 2, 1],
      ["f1", 4, 0],
    ],
  };
  /** 2.0: on index 0, the changeset's start (f0 = 0, f1 = 0). */
  const v2: Shape = {
    to: 0,
    restore: [
      ["f0", 2, 0],
      ["f1", 4, 0],
    ],
  };
  const fails = (a: Shape, b: Shape, triggers = ON) => {
    const out = left(trace(a), trace(b), BE, triggers);
    expect(out).toContain(`changed hook onFactsBatch ${7 + (a.after ?? 1)}`);

    return out;
  };

  it("control: the same keys with different values are excused, and the case ends there", () => {
    expect(left(trace(v1), trace(v2), BE, ON)).toEqual([]);
  });

  it("control: 2.0's batch may hold a key 1.35's does not (deep seed 24301's shape)", () => {
    // 1.35 lands on index 1, inside, and its restore writes one fact.
    const inside: Shape = { to: 1, restore: [["f0", 3, 1]], after: 2 };
    const start: Shape = {
      to: 0,
      restore: [
        ["f0", 3, 0],
        ["f1", 4, 0],
      ],
      after: 2,
    };
    const nav = { op: "back", steps: 3 };
    expect(
      left(trace({ ...inside, nav }), trace({ ...start, nav }), BE, ON),
    ).toEqual([]);
  });

  it("the L10 entry does not take it: it needs a second key that differs", () => {
    const l10 = ROWS.filter((d) => d.id !== BE_ID);
    expect(left(trace(v1), trace(v2), l10, ON)).toContain(
      "changed hook onFactsBatch 8",
    );
  });

  it("without the trigger it fails", () => {
    fails(v1, v2, []);
  });

  it("a plain back with no changeset fails", () => {
    const plain = { open: "no changeset", close: "none closed" };
    fails({ ...v1, ...plain }, { ...v2, ...plain });
    // An opened changeset that never closed.
    fails({ ...v1, close: "none closed" }, { ...v2, close: "none closed" });
  });

  it("a back that does not cross the boundary fails", () => {
    // From index 5, past the changeset: 1.35 lands on index 4 and 2.0 on
    // index 3, both after its end (index 2).
    fails(
      { to: 4, restore: [["f0", 4, 3]], after: 3 },
      { to: 3, restore: [["f0", 4, 2]], after: 3 },
    );
    // 2.0 on the changeset's end, not its start.
    fails(v1, { to: 2, restore: [["f0", 2, 1]] });
    // 1.35 on the start as well: not inside.
    fails({ ...v2, restore: [["f0", 2, 0]] }, v2);
    // 2.0 inside too.
    fails({ to: 2, restore: [["f0", 2, 1]] }, v1);
  });

  it("2.0 landing on the start with a wrong fact value fails", () => {
    fails(v1, {
      to: 0,
      restore: [
        ["f0", 2, 9],
        ["f1", 4, 0],
      ],
    });
    // A fact left as the changeset wrote it.
    fails(v1, { to: 0, restore: [["f0", 2, 0]] });
    // A fact the system did not hold when the changeset began.
    fails(v1, { to: 0, restore: [...v2.restore, ["g0", 1, 0]] });
  });

  it("a write outside a batch (onFactSet) counts as a fact the engine holds", () => {
    // After the changeset, f0 is written back to 0 by a plain set, which
    // reports onFactSet and no batch: 2.0's restore then writes f1 only.
    const set = (s: Shape): TraceEntry[] =>
      trace(s).map((e) =>
        e.k === "hook" &&
        e.hook === "onFactsBatch" &&
        (e.args[0] as { prev: Json }[])[0]?.prev === 1 &&
        (e.args[0] as { origin: Json }[])[0]?.origin === "authored"
          ? ({ k: "hook", hook: "onFactSet", args: ["f0", 0, 1] } as TraceEntry)
          : e,
      );
    const inside: Shape = { to: 1, restore: [["f0", 0, 1]] };
    expect(
      left(set(inside), set({ to: 0, restore: [["f1", 4, 0]] }), BE, ON),
    ).toEqual([]);
    // Read as a batch alone, f0 would still be 1 there: a restore that
    // leaves f0 at 2 after a set to 2 still fails.
    const two = (s: Shape): TraceEntry[] =>
      set(s).map((e) =>
        e.k === "hook" && e.hook === "onFactSet"
          ? ({ ...e, args: ["f0", 2, 1] } as TraceEntry)
          : e,
      );
    expect(
      left(two(inside), two({ to: 0, restore: [["f1", 4, 0]] }), BE, ON),
    ).toContain("changed hook onFactsBatch 8");
  });

  it("a goTo and a forward fail", () => {
    const navs: Json[] = [
      { op: "goTo", position: 0 },
      { op: "forward", steps: 2 },
    ];
    for (const nav of navs) {
      fails({ ...v1, nav }, { ...v2, nav });
    }
  });

  it("a batch that is not a restore's fails", () => {
    const authored = (s: Shape): TraceEntry[] =>
      trace(s).map((e) =>
        e.k === "hook" && e.hook === "onFactsBatch"
          ? ({
              ...e,
              args: [
                (e.args[0] as Record<string, Json>[]).map((c) => ({
                  ...c,
                  origin: "authored",
                })),
              ],
            } as TraceEntry)
          : e,
      );
    expect(left(authored(v1), authored(v2), BE, ON)).toContain(
      "changed hook onFactsBatch 8",
    );
  });

  // Review fix 1: steps left after the changeset's start. Snapshots 1 to 6
  // (indexes 0 to 5): f0 = f1 = 0; f0 = 5; a changeset over snapshots 2 to
  // 5 (f0 = 6, f1 = 4, f0 = 7); f1 = 8. Then a `back` from index 5.
  describe("steps left after the changeset's start go on before it", () => {
    const snapshot = (id: number, f0: number, f1: number) =>
      ({
        k: "hook",
        hook: "onSnapshot",
        args: [
          { facts: { f0, f1 }, id, trigger: "facts-changed", ordered: true },
        ],
      }) as TraceEntry;
    const long = (
      steps: number,
      to: number,
      restore: [string, Json, Json][],
      first: TraceEntry[] = [snapshot(1, 0, 0)],
    ): TraceEntry[] => [
      ...run(2, "start", [
        batch("authored", [
          ["f0", { $undefined: true }, 0],
          ["f1", { $undefined: true }, 0],
        ]),
        ...first,
      ]),
      ...run(3, "write f0", [
        batch("authored", [["f0", 0, 5]]),
        snapshot(2, 5, 0),
      ]),
      ...run(4, { op: "begin" }, [history([1, 2], 1)]),
      ...run(5, "write f0", [batch("authored", [["f0", 5, 6]])]),
      ...run(6, "write f1", [batch("authored", [["f1", 0, 4]])]),
      ...run(7, "write f0", [batch("authored", [["f0", 6, 7]])]),
      ...run(8, { op: "end" }, [history([1, 2, 3, 4, 5], 4)]),
      ...run(9, "write f1", [
        batch("authored", [["f1", 4, 8]]),
        snapshot(6, 7, 8),
      ]),
      ...run(10, { op: "back", steps }, [
        batch("restore", restore),
        navigate(5, to),
        history([1, 2, 3, 4, 5, 6], to),
      ]),
    ];
    const BACK = "changed hook onFactsBatch 10";
    /** 1.35, `back 3`: 5 - 3 = index 2, inside (f0 = 6, f1 = 0). */
    const inside = long(3, 2, [
      ["f0", 7, 6],
      ["f1", 8, 0],
    ]);
    /** 2.0 by the core-next pin: the end, the start, one plain step: index 0. */
    const right: [string, Json, Json][] = [
      ["f0", 7, 0],
      ["f1", 8, 0],
    ];

    it("control: 2.0 one plain step before the start, with its snapshot's facts, is excused", () => {
      expect(left(inside, long(3, 0, right), BE, ON)).toEqual([]);
      expect(left(inside, long(3, 0, right), ROWS, ON)).toEqual([]);
    });

    it("a 2.0 that stops on the start and drops the step left fails", () => {
      const dropped = long(3, 1, [
        ["f0", 7, 5],
        ["f1", 8, 0],
      ]);
      expect(left(inside, dropped, BE, ON)).toContain(BACK);
      expect(left(inside, dropped, ROWS, ON)).toContain(BACK);
    });

    it("the right index with a fact that differs from its snapshot fails", () => {
      const wrong: [string, Json, Json][] = [
        ["f0", 7, 5],
        ["f1", 8, 0],
      ];
      expect(left(inside, long(3, 0, wrong), BE, ON)).toContain(BACK);
      // A snapshot that says otherwise, and no snapshot record at all.
      expect(
        left(inside, long(3, 0, right, [snapshot(1, 0, 3)]), BE, ON),
      ).toContain(BACK);
      expect(left(inside, long(3, 0, right, []), BE, ON)).toContain(BACK);
    });

    it("control: with no step left (`back 2`) the start is still the landing", () => {
      // 1.35: index 3, inside (f0 = 6, f1 = 4). 2.0: the end, then the start.
      const theirs = long(2, 3, [
        ["f0", 7, 6],
        ["f1", 8, 4],
      ]);
      const start: [string, Json, Json][] = [
        ["f0", 7, 5],
        ["f1", 8, 0],
      ];
      expect(left(theirs, long(2, 1, start), BE, ON)).toEqual([]);
      // One step too far fails.
      expect(left(theirs, long(2, 0, right), BE, ON)).toContain(BACK);
    });
  });
});
