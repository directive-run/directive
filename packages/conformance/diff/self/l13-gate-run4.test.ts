// The L13 gate's run 4 (GATE-13.md): run 3's two stops, each an approved
// row in a form its signed entries did not reach, signed in that form only
// on the owner's instruction ("Yes, run 4, sign both (Recommended)",
// 2026-11-30).
//
// GATE-1 row a's knock-on (deep seed 1): under onResolverError "retry" 2.0
// runs a failed resolver again and 1.35 never does. Where that second
// run's write withdraws the requirements of resolvers still in flight, 2.0
// cancels them and 1.35 reports their completion. The `afterRetryWrite`
// entries cover those completion records only.
//
// Row (be)'s second form (deep seed 24301): a `back` of two or more steps
// from a closed changeset's own end lands on its start on 1.35 and the
// rest of the steps before it on 2.0. The `fromChangesetEnd` entry covers
// the restore's batch only where 2.0's restore leaves the snapshot it took
// at the index it lands on.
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
  markAfterRetryWrite,
  readDivergences,
  stepOps,
} from "../scenario.js";

const ALL = readDivergences();
const A_IDS = [
  "l13-fuzz-a-external-wrote-missing-after-retry-write",
  "l13-fuzz-a-hook-onResolverComplete-missing-after-retry-write",
  "l13-fuzz-a-observe-resolver-complete-missing-after-retry-write",
  "l13-fuzz-a-hook-onRequirementMet-missing-after-retry-write",
  "l13-fuzz-a-observe-requirement-met-missing-after-retry-write",
];
const BE_ID = "l13-fuzz-be-hook-onFactsBatch-changed-back-from-changeset-end";
const A = ALL.filter((d) => A_IDS.includes(d.id));
const BE = ALL.filter((d) => d.id === BE_ID);
const QUIRK_A = ALL.filter((d) => d.group === "quirk-a");
const ROW_BE = ALL.filter((d) => d.group === "row-be");

const hook = (name: string, ...args: Json[]) =>
  ({ k: "hook", hook: name, args }) as TraceEntry;
const external = (...data: Json[]) => ({ k: "external", data }) as TraceEntry;
const observe = (event: Json) => ({ k: "observe", event }) as TraceEntry;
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
const marked = (reference: TraceEntry[], candidate: TraceEntry[]) =>
  markAfterRetryWrite(
    markAcrossChangeset(
      compareContract(reference, candidate, "v2"),
      reference,
      candidate,
    ),
    reference,
    candidate,
  );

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
    marked(reference, candidate),
    entries,
    triggers,
    steps,
    reference,
  );

  return explain(FUZZ_SCENARIO, diffs, entries, triggers, steps)
    .unexplained.map((d) => `${d.op} ${d.stream} ${d.kind} ${d.step}`)
    .sort();
};

describe("the run-4 entries are signed on the owner's instruction", () => {
  it("six entries, each quoting the run-4 answer", () => {
    expect(A.map((d) => d.id).sort()).toEqual([...A_IDS].sort());
    expect(BE).toHaveLength(1);
    for (const d of [...A, ...BE]) {
      expect(d.reason).toContain("the L13 gate's run 4");
      expect(d.reason).toContain(
        'he answered "Yes, run 4, sign both (Recommended)" (2026-11-30)',
      );
      expect(d).toMatchObject({ approvedBy: "Jason Comes", engine: "v2" });
    }
    for (const d of A) {
      expect(d).toMatchObject({
        op: "missing",
        afterRetryWrite: true,
        when: ["resolverRetry"],
        group: "quirk-a",
      });
      expect(d.ends).toBeUndefined();
    }
    expect(BE[0]).toMatchObject({
      op: "changed",
      during: "back",
      fromChangesetEnd: true,
      ends: true,
      when: ["changesetSteps"],
      group: "row-be",
    });
    expect(BE[0]?.acrossChangeset).toBeUndefined();
  });

  it("no other entry reads the two marks", () => {
    expect(
      ALL.filter((d) => d.afterRetryWrite !== undefined).map((d) => d.id),
    ).toEqual(A_IDS);
    expect(
      ALL.filter((d) => d.fromChangesetEnd !== undefined).map((d) => d.id),
      // The navigate call's twin (seed 282449414's case 2056,
      // diff/self/l13-be-navigate-first.test.ts).
    ).toEqual([
      BE_ID,
      "l13-fuzz-be-hook-onHistoryNavigate-changed-back-from-changeset-end",
    ]);
  });
});

describe("row a's knock-on: completions of runs the re-dispatched run's write cancelled", () => {
  const ON = ["resolverRetry"];
  const req = (n: number): Json => ({
    fromConstraint: `a::c${n}`,
    id: `A${n}:{}`,
    requirement: { type: `A${n}` },
  });
  const start = (n: number, attempt: number) => [
    hook("onResolverStart", `a::r${n}`, req(n)),
    observe({
      requirementId: `A${n}:{}`,
      resolver: `a::r${n}`,
      type: "resolver.start",
    }),
    external("start", `a.r${n}`, attempt),
  ];
  const wrote = (n: number, attempt: number) =>
    external("wrote", `a.r${n}`, attempt);
  const reported = (n: number) => [
    hook("onResolverComplete", `a::r${n}`, req(n), 5),
    observe({
      duration: 5,
      requirementId: `A${n}:{}`,
      resolver: `a::r${n}`,
      type: "resolver.complete",
    }),
    hook("onRequirementMet", req(n), `a::r${n}`),
    observe({
      byResolver: `a::r${n}`,
      id: `A${n}:{}`,
      type: "requirement.met",
    }),
  ];
  const done = (n: number, attempt: number) => [
    wrote(n, attempt),
    ...reported(n),
  ];
  const failed = (n: number) => [
    hook("onResolverError", `a::r${n}`, req(n), {
      $error: { name: "Error", message: `a.r${n} attempt 1` },
    }),
  ];
  const pass = (...inside: TraceEntry[]) => [
    hook("onReconcileStart", {}),
    ...inside,
    hook("onReconcileEnd", {}),
  ];
  const set = hook("onFactSet", "a::f0", 0, 6);
  const cancel = (n: number, attempt: number) => [
    external("aborted", `a.r${n}`, attempt),
    hook("onResolverCancel", `a::r${n}`, req(n)),
    hook("onRequirementCanceled", req(n)),
    observe({ id: `A${n}:{}`, type: "requirement.canceled" }),
  ];
  const opening = run(1, "write f0", [
    ...start(2, 1),
    ...start(0, 1),
    ...start(1, 1),
  ]);

  /** 1.35: r2 fails and never runs again; r0 and r1 finish. */
  const v1 = (r0: TraceEntry[] = done(0, 1), fails = failed(2)) => [
    ...opening,
    ...run(2, "settle", [
      ...fails,
      ...pass(),
      ...r0,
      ...pass(),
      set,
      ...done(1, 1),
      ...pass(),
    ]),
    ...run(3, "settle again", []),
  ];
  interface Shape {
    /** The run of r2 that 2.0 starts after the failure. */
    again?: number;
    fails?: TraceEntry[];
    /** Between the re-run's write and the cancelling pass. */
    between?: TraceEntry[];
    /** The cancelling pass's records. */
    cancels?: TraceEntry[];
    /** Records at the start of the settle step. */
    first?: TraceEntry[];
    /** The step the cancelling pass is in. */
    cancelIn?: 2 | 3;
  }
  /** 2.0: r2 runs again, writes, and the pass after the write cancels r0 and r1. */
  const v2 = ({
    again = 2,
    fails = failed(2),
    between = [],
    cancels = [...cancel(0, 1), ...cancel(1, 1)],
    first = [],
    cancelIn = 2,
  }: Shape = {}) => [
    ...opening,
    ...run(2, "settle", [
      ...first,
      ...fails,
      ...pass(),
      ...pass(...start(2, again)),
      set,
      wrote(2, again),
      ...between,
      ...(cancelIn === 2 ? pass(...cancels) : []),
      ...(cancelIn === 2 ? reported(2) : []),
    ]),
    ...run(3, "settle again", cancelIn === 3 ? pass(...cancels) : []),
  ];
  const COMPLETION = [
    "missing external wrote 2",
    "missing hook onRequirementMet 2",
    "missing hook onResolverComplete 2",
    "missing observe requirement.met 2",
    "missing observe resolver.complete 2",
  ];
  /** The marked differences, by kind and the resolver 1.35's record names. */
  const marks = (reference: TraceEntry[], candidate: TraceEntry[]) =>
    marked(reference, candidate)
      .filter((d) => d.afterRetryWrite === true)
      .map((d) => `${d.kind} ${/r\d/.exec(JSON.stringify(d.reference))?.[0]}`)
      .sort();
  const five = (r: string) =>
    [
      `onRequirementMet ${r}`,
      `onResolverComplete ${r}`,
      `requirement.met ${r}`,
      `resolver.complete ${r}`,
      `wrote ${r}`,
    ].sort();
  const of = (all: string[], r: string) => all.filter((m) => m.endsWith(r));
  /** The completion records of r0 that 2.0 lacks, whatever is marked. */
  const lacksR0 = (reference: TraceEntry[], candidate: TraceEntry[]) =>
    compareContract(reference, candidate, "v2")
      .filter(
        (d) => d.op === "missing" && JSON.stringify(d.reference).includes("r0"),
      )
      .map((d) => d.kind)
      .sort();

  it("control: the completions of both cancelled runs are marked, and only those", () => {
    // r0's five, and those of r1's that the alignment left unpaired (its
    // others pair with r2's own completion, as changed records).
    const all = marks(v1(), v2());
    expect(of(all, "r0")).toEqual(five("r0"));
    expect(of(all, "r1").length).toBeGreaterThan(0);
    expect(five("r1")).toEqual(expect.arrayContaining(of(all, "r1")));
    expect(all).toHaveLength(5 + of(all, "r1").length);
    expect(lacksR0(v1(), v2())).toEqual(
      [
        "onRequirementMet",
        "onResolverComplete",
        "requirement.met",
        "resolver.complete",
        "wrote",
      ].sort(),
    );
  });

  it("control: the five entries excuse them, and nothing else", () => {
    const out = left(v1(), v2(), A, ON);
    for (const line of COMPLETION) {
      expect(out).not.toContain(line);
    }
    // The re-dispatch itself and the cancels stay the row a entries'.
    expect(out).toContain("extra hook onResolverStart 2");
    expect(out).toContain("extra hook onResolverCancel 2");
    // With row a's entries the case passes whole.
    expect(left(v1(), v2(), QUIRK_A, ON)).toEqual([]);
  });

  it("with another boundary (no resolverRetry trigger) they fail", () => {
    for (const triggers of [[], ["resolverRetryLater"]]) {
      const out = left(v1(), v2(), A, triggers);
      for (const line of COMPLETION) {
        expect(out).toContain(line);
      }
    }
  });

  it("with no re-dispatch they fail: the writing run is the first", () => {
    expect(marks(v1(), v2({ again: 1 }))).toEqual([]);
    expect(lacksR0(v1(), v2({ again: 1 }))).toHaveLength(5);
    const out = left(v1(), v2({ again: 1 }), A, ON);
    for (const line of COMPLETION) {
      expect(out).toContain(line);
    }
  });

  it("where 1.35 starts that run too they fail", () => {
    const both = [...v1(), external("start", "a.r2", 2)];
    expect(marks(both, v2())).toEqual([]);
    expect(lacksR0(both, v2())).toHaveLength(5);
  });

  it("where the resolver never failed they fail", () => {
    expect(marks(v1(undefined, []), v2({ fails: [] }))).toEqual([]);
    // 2.0 alone reports no failure before its second run.
    expect(marks(v1(), v2({ fails: [] }))).toEqual([]);
    expect(lacksR0(v1(), v2({ fails: [] }))).toHaveLength(5);
  });

  it("a run 2.0 did not cancel fails", () => {
    const one = v2({ cancels: cancel(1, 1) });
    expect(of(marks(v1(), one), "r0")).toEqual([]);
    expect(of(marks(v1(), one), "r1").length).toBeGreaterThan(0);
    expect(lacksR0(v1(), one)).toHaveLength(5);
    const out = left(v1(), one, A, ON);
    for (const line of COMPLETION) {
      expect(out).toContain(line);
    }
  });

  it("a cancel another write caused fails", () => {
    // A fact record between the re-run's write and the cancelling pass.
    const other = v2({ between: [hook("onFactSet", "a::f0", 3, 0)] });
    expect(marks(v1(), other)).toEqual([]);
    expect(lacksR0(v1(), other)).toHaveLength(5);
    const batch = v2({
      between: [
        hook("onFactsBatch", [
          { key: "a::f0", origin: "authored", prev: 0, type: "set", value: 3 },
        ]),
      ],
    });
    expect(marks(v1(), batch)).toEqual([]);
  });

  it("a cancel in a later pass, or a later step, fails", () => {
    expect(marks(v1(), v2({ between: pass() }))).toEqual([]);
    expect(lacksR0(v1(), v2({ between: pass() }))).toHaveLength(5);
    expect(marks(v1(), v2({ cancelIn: 3 }))).toEqual([]);
    expect(lacksR0(v1(), v2({ cancelIn: 3 }))).toHaveLength(5);
  });

  it("a run 2.0 finished fails: its write is on 2.0", () => {
    const wroteIt = v2({ first: [wrote(0, 1)], cancels: cancel(0, 1) });
    expect(of(marks(v1(), wroteIt), "r0")).toEqual([]);
    expect(lacksR0(v1(), wroteIt)).toHaveLength(4);
  });

  it("another run of the resolver fails: 2.0 cancelled run 1, 1.35 reports run 2", () => {
    const second = v1(done(0, 2));
    expect(of(marks(second, v2()), "r0")).toEqual([]);
    expect(lacksR0(second, v2())).toHaveLength(5);
  });

  it("a record that is not a run's completion is never marked", () => {
    // 1.35 alone starts r0 again: its start records are missing on 2.0.
    const more = [...v1(), ...run(4, "more", start(0, 2))];
    const mine = [...v2(), ...run(4, "more", [])];
    expect(marks(more, mine)).toEqual(marks(v1(), v2()));
    expect(of(marks(more, mine), "r0")).toEqual(five("r0"));
    expect(left(more, mine, A, ON)).toContain("missing hook onResolverStart 4");
  });
});

describe("row (be): a back of two or more steps from a changeset's own end", () => {
  const ON = ["changesetSteps"];
  const batch = (
    origin: string,
    changes: [key: string, prev: Json, value: Json][],
  ) =>
    hook(
      "onFactsBatch",
      changes.map(([key, prev, value]) => ({
        key,
        origin,
        prev,
        type: "set",
        value,
      })),
    );
  const snapshot = (id: number, f0: number, f1: number) =>
    hook("onSnapshot", {
      facts: { f0, f1 },
      id,
      trigger: "facts-changed:f0",
      ordered: true,
    });
  const history = (ids: number[], index: number) =>
    external("history", {
      changes: ids.length,
      ids,
      index,
      length: ids.length,
      ordered: true,
    });
  const navigate = (from: number, to: number) =>
    hook("onHistoryNavigate", from, to);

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
    /** The snapshot ids the trace has no onSnapshot record of. */
    unseen?: number[];
  }
  /**
   * Snapshots 1 to 3 (f0 = 0, 7, 5; f1 = 0), indexes 0 to 2. A changeset
   * from snapshot 3 writes f0 = 1 (snapshot 4) and f1 = 4 (snapshot 5),
   * and ends on index 4; then `after` more writes of f0; then the
   * navigation from the last index.
   */
  const trace = ({
    open = { op: "begin" },
    close = { op: "end" },
    nav = { op: "back", steps: 2 },
    to,
    restore,
    after = 0,
    unseen = [],
  }: Shape): TraceEntry[] => {
    const ids = Array.from({ length: 5 + after }, (_, k) => k + 1);
    const seen = (id: number, f0: number, f1: number) =>
      unseen.includes(id) ? [] : [snapshot(id, f0, f1)];

    return [
      ...run(2, "start", [
        batch("authored", [
          ["f0", { $undefined: true }, 0],
          ["f1", { $undefined: true }, 0],
        ]),
        ...seen(1, 0, 0),
      ]),
      ...run(3, "write f0", [
        batch("authored", [["f0", 0, 7]]),
        ...seen(2, 7, 0),
      ]),
      ...run(4, "write f0", [
        batch("authored", [["f0", 7, 5]]),
        ...seen(3, 5, 0),
      ]),
      ...run(5, open, [history([1, 2, 3], 2)]),
      ...run(6, "write f0", [
        batch("authored", [["f0", 5, 1]]),
        ...seen(4, 1, 0),
      ]),
      ...run(7, "write f1", [
        batch("authored", [["f1", 0, 4]]),
        ...seen(5, 1, 4),
      ]),
      ...run(8, close, [history([1, 2, 3, 4, 5], 4)]),
      ...Array.from({ length: after }, (_, k) =>
        run(9 + k, `write f0 again ${k}`, [
          batch("authored", [["f0", 1 + k, 2 + k]]),
          ...seen(6 + k, 2 + k, 4),
        ]),
      ).flat(),
      ...run(9 + after, nav, [
        batch("restore", restore),
        navigate(ids.length - 1, to),
        history(ids, to),
      ]),
    ];
  };
  /** 1.35: `back 2` from the end lands on index 2, the start (f0 = 5, f1 = 0). */
  const v1: Shape = {
    to: 2,
    restore: [
      ["f0", 1, 5],
      ["f1", 4, 0],
    ],
  };
  /** 2.0: on index 1, one before the start (f0 = 7, f1 = 0). */
  const v2: Shape = {
    to: 1,
    restore: [
      ["f0", 1, 7],
      ["f1", 4, 0],
    ],
  };
  const fails = (a: Shape, b: Shape, triggers = ON, entries = BE) => {
    const out = left(trace(a), trace(b), entries, triggers);
    expect(out).toContain(`changed hook onFactsBatch ${9 + (a.after ?? 0)}`);

    return out;
  };

  it("control: back 2 from the end is excused, and the case ends there (deep seed 24301's shape)", () => {
    expect(left(trace(v1), trace(v2), BE, ON)).toEqual([]);
    const diffs = marked(trace(v1), trace(v2)).filter(
      (d) => d.kind === "onFactsBatch",
    );
    expect(diffs.length).toBeGreaterThan(0);
    for (const d of diffs) {
      expect(d.fromChangesetEnd).toBe(true);
      expect(d.acrossChangeset).toBeUndefined();
    }
  });

  it("control: back 3, and a back past the first snapshot, land on index 0", () => {
    const first: Shape = {
      to: 0,
      restore: [
        ["f0", 1, 0],
        ["f1", 4, 0],
      ],
    };
    for (const steps of [3, 4]) {
      const nav = { op: "back", steps };
      expect(
        left(trace({ ...v1, nav }), trace({ ...first, nav }), BE, ON),
      ).toEqual([]);
    }
  });

  it("the older row (be) entries do not take it", () => {
    fails(
      v1,
      v2,
      ON,
      ROW_BE.filter((d) => d.id !== BE_ID),
    );
  });

  it("without the trigger it fails", () => {
    fails(v1, v2, []);
  });

  it("a back with no changeset fails", () => {
    const plain = { open: "no changeset", close: "none closed" };
    fails({ ...v1, ...plain }, { ...v2, ...plain });
    // An opened changeset that never closed.
    fails({ ...v1, close: "none closed" }, { ...v2, close: "none closed" });
  });

  it("a forward and a goTo fail", () => {
    const navs: Json[] = [
      { op: "forward", steps: 2 },
      { op: "goTo", position: 1 },
    ];
    for (const nav of navs) {
      fails({ ...v1, nav }, { ...v2, nav });
    }
  });

  it("a back of one step fails", () => {
    const nav = { op: "back", steps: 1 };
    fails({ ...v1, nav }, { ...v2, nav });
  });

  it("2.0 landing there with facts that differ from its snapshot fails", () => {
    // A wrong value.
    fails(v1, {
      to: 1,
      restore: [
        ["f0", 1, 9],
        ["f1", 4, 0],
      ],
    });
    // A fact left as the changeset wrote it.
    fails(v1, { to: 1, restore: [["f0", 1, 7]] });
    // A fact the snapshot does not hold.
    fails(v1, { to: 1, restore: [...v2.restore, ["g0", 1, 0]] });
    // No snapshot record of the index it lands on.
    fails({ ...v1, unseen: [2] }, { ...v2, unseen: [2] });
  });

  it("2.0 landing on another index fails, its facts right for that index", () => {
    // Index 0, two before the start, with snapshot 1's facts.
    fails(v1, {
      to: 0,
      restore: [
        ["f0", 1, 0],
        ["f1", 4, 0],
      ],
    });
    // Index 3, inside the changeset, with snapshot 4's facts.
    fails(v1, { to: 3, restore: [["f1", 4, 0]] });
  });

  it("1.35 landing anywhere but the start fails", () => {
    // Inside the changeset.
    fails({ to: 3, restore: [["f1", 4, 0]] }, v2);
    // Where 2.0 lands, with another fact.
    fails(
      {
        to: 1,
        restore: [
          ["f0", 1, 8],
          ["f1", 4, 0],
        ],
      },
      v2,
    );
  });

  it("a back from past the changeset's end fails", () => {
    // One snapshot after the end: 1.35 on the start, 2.0 one before it.
    fails(
      {
        to: 2,
        restore: [
          ["f0", 2, 5],
          ["f1", 4, 0],
        ],
        after: 1,
      },
      {
        to: 1,
        restore: [
          ["f0", 2, 7],
          ["f1", 4, 0],
        ],
        after: 1,
      },
      ON,
      ROW_BE,
    );
  });

  it("a batch that is not a restore's fails", () => {
    const authored = (s: Shape): TraceEntry[] =>
      trace(s).map((e, at, all) =>
        e.k === "hook" &&
        e.hook === "onFactsBatch" &&
        all[at + 1]?.k === "hook" &&
        (all[at + 1] as { hook?: string }).hook === "onHistoryNavigate"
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
      "changed hook onFactsBatch 9",
    );
  });
});
