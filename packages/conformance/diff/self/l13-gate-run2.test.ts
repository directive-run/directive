/**
 * Row (cg), signed at the L13 gate's run 2 (the owner's "Approve 2.0's:
 * report once (Recommended)", 2026-11-28): when a batched resolver that
 * returns per-item results fails under the "throw" strategy, 1.35 reports
 * the error to plugins twice (onError and onErrorRecovery, two times each)
 * and 2.0 once.
 *
 * The row's four entries are narrow:
 * - PR seed 2's shrunk case, run on both engines, is fully explained, built
 *   through createTestSystem and plainly.
 * - Read by the row's entries alone, the second pair is covered and the
 *   pairing form is covered only where 2.0's record equals 1.35's own
 *   unpaired record.
 * - The same extra pair under "skip", under "retry-later", for a single
 *   (non-batch) resolver, with a different error, a third report, a batch
 *   that is not the with-results form, and a 2.0 report 1.35 never made,
 *   each still fail.
 */
import { describe, expect, it } from "vitest";
import { type Difference, compareContract } from "../compare.js";
import { PAIR } from "../fingerprint.js";
import { type FuzzSpec, toScenario } from "../fuzz/model.js";
import type { Json } from "../normalize.js";
import type { TraceEntry } from "../record.js";
import {
  FUZZ_SCENARIO,
  explain,
  markReportedTwice,
  readDivergences,
  reportedTwiceForm,
  runScenario,
  stepOps,
  unpairedHalf,
} from "../scenario.js";

const ALL = readDivergences();
const MISSING = [
  "l13-cg-hook-onError-second-report-missing",
  "l13-cg-hook-onErrorRecovery-second-report-missing",
];
const CHANGED = [
  "l13-cg-hook-onError-second-report-changed",
  "l13-cg-hook-onErrorRecovery-second-report-changed",
];
const ROW = ALL.filter((d) => d.group === "row-cg");

/** PR seed 2's shrunk counterexample (diff-notes l13gate/tri2/specs/s2.json). */
const SEED_2 = {
  modules: [
    {
      facts: 1,
      date: false,
      derivations: [],
      events: [{ target: 0, add: false }],
      constraints: [
        {
          fact: 0,
          atLeast: 0,
          crossAtLeast: null,
          priority: 0,
          writes: 0,
          value: 0,
          delay: 1,
          fails: 1,
          retry: 0,
          timeout: null,
        },
      ],
      effects: [],
      source: null,
    },
  ],
  boundary: "throw",
  history: false,
  trace: false,
  steps: [{ op: "set", module: 0, fact: 0, value: 0 }],
  batch: {
    sources: [{ fact: 0, atLeast: 0, items: 1, abortOn: false }],
    handler: "results",
    failing: "all",
    windowMs: 0,
    maxSize: null,
    delay: 0,
    fails: 1,
    retry: 0,
    timeout: null,
    writes: 0,
    value: 0,
  },
  via: "testSystem",
} as unknown as FuzzSpec;

/** The case's triggers, as the model derives them for the shrunk case. */
const THROW = [
  "resolverRejects",
  "settleStop",
  "throw",
  "batched",
  "batchWithResults",
  "batchFails",
  "batchAllFail",
  "ignoresAbort",
];
const without = (...names: string[]) => THROW.filter((t) => !names.includes(t));

const batchError = (message = "a.rb 0.0 attempt 1", item = "0.0") => ({
  $error: {
    name: "DirectiveError",
    message,
    context: {
      fromConstraint: "b0",
      id: `AB:{"item":"${item}"}`,
      requirement: { item, type: "AB" },
    },
    recoverable: true,
    source: "resolver",
    sourceId: "rb",
  },
});
const singleError = (n = 0) => ({
  $error: {
    name: "DirectiveError",
    message: `a.r${n} attempt 1`,
    context: {
      fromConstraint: `c${n}`,
      id: `A${n}:{}`,
      requirement: { type: `A${n}` },
    },
    recoverable: true,
    source: "resolver",
    sourceId: `r${n}`,
  },
});
/** One report of `error` to plugins: onError, then onErrorRecovery. */
const report = (error: unknown, strategy = "throw") =>
  [
    { k: "hook", hook: "onError", args: [error] },
    { k: "hook", hook: "onErrorRecovery", args: [error, strategy] },
  ] as TraceEntry[];
const caseOf = (records: TraceEntry[]) =>
  [
    { k: "step", i: 1, step: { op: "settle" } },
    { k: "async", i: 1 },
    ...records,
  ] as TraceEntry[];
const brief = (d: Difference) =>
  `${d.op} ${d.kind}${d.path ? ` ${d.path}` : ""}`;
const marked = (reference: TraceEntry[], candidate: TraceEntry[]) =>
  markReportedTwice(
    compareContract(reference, candidate, "v2"),
    reference,
    candidate,
  );
/** What the entries of `by` leave unexplained of 2.0's records against 1.35's. */
const judge = (
  onV1: TraceEntry[],
  onV2: TraceEntry[],
  triggers: string[],
  by = ROW,
) => {
  const reference = caseOf(onV1);
  const candidate = caseOf(onV2);
  const r = explain(
    FUZZ_SCENARIO,
    marked(reference, candidate),
    by,
    triggers,
    stepOps(reference),
  );

  return { left: r.unexplained.map(brief), used: r.used.sort() };
};

const E = batchError();
const twice = [...report(E), ...report(E)];
const once = report(E);

describe("row (cg): the entries are signed on the owner's answer", () => {
  it("quotes the answer with its date, and never ends a case", () => {
    expect(ROW.map((d) => d.id).sort()).toEqual(
      [...MISSING, ...CHANGED].sort(),
    );
    for (const d of ROW) {
      expect(d.approvedBy).toBe("Jason Comes");
      expect(d.date).toBe("2026-11-28");
      expect(d.engine).toBe("v2");
      expect(d.ends).toBeUndefined();
      expect(d.reportedTwice).toBe(true);
      expect(d.when).toEqual([
        "batched",
        "batchWithResults",
        "batchFails",
        "throw",
      ]);
      expect(d.reason).toContain('"Approve 2.0\'s: report once (Recommended)"');
      expect(d.reason).toContain("2026-11-28");
    }
  });
});

describe("row (cg): PR seed 2's shrunk case is fully explained", () => {
  const explained = async (spec: FuzzSpec) => {
    const scenario = toScenario(spec);
    expect(scenario.triggers).toEqual(expect.arrayContaining(THROW));
    const result = await runScenario(scenario);
    expect(result.unexplained.map(brief)).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.used).toEqual(expect.arrayContaining(CHANGED));
  };

  it("through createTestSystem: 0 unexplained, and the pairing entries cover the pairs", async () => {
    await explained(SEED_2);
  }, 120_000);

  it("built plainly: 0 unexplained, and the pairing entries cover the pairs", async () => {
    await explained({ ...SEED_2, via: undefined } as unknown as FuzzSpec);
  }, 120_000);

  it("under skip and retry-later the engines agree, and no entry is used", async () => {
    for (const boundary of ["skip", "retry-later"]) {
      const result = await runScenario(
        toScenario({ ...SEED_2, boundary } as unknown as FuzzSpec),
      );
      expect(result.ok).toBe(true);
      expect(result.used).toEqual([]);
    }
  }, 120_000);
});

describe("row (cg): what the row's entries cover, read alone", () => {
  it("the second onError and onErrorRecovery of one batch item", () => {
    expect(judge(twice, once, THROW)).toEqual({ left: [], used: MISSING });
  });

  it("two items, each reported twice", () => {
    const other = batchError("a.rb 0.1 attempt 1", "0.1");
    expect(
      judge(
        [...twice, ...report(other), ...report(other)],
        [...once, ...report(other)],
        THROW,
      ).left,
    ).toEqual([]);
  });

  it("the pairing form: the pairs are covered, 1.35's own unpaired record is not the row's", () => {
    const next = report(singleError());
    const reference = [...twice, ...next];
    const candidate = [...once, ...next];
    const diffs = marked(caseOf(reference), caseOf(candidate));
    // The comparison pairs 1.35's second report with 2.0's next error.
    expect(diffs.some((d) => d.op === "changed")).toBe(true);
    expect(
      diffs.filter((d) => d.op === "changed").every((d) => d.reportedTwice),
    ).toBe(true);
    expect(judge(reference, candidate, THROW)).toEqual({
      left: ["missing onError", "missing onErrorRecovery"],
      used: CHANGED,
    });
    // With every signed entry, as a run judges it: nothing is left.
    expect(judge(reference, candidate, THROW, ALL).left).toEqual([]);
  });
});

describe("row (cg): nearby shapes still fail", () => {
  const all = (n: number) => [
    ...Array(n).fill("missing onError"),
    ...Array(n).fill("missing onErrorRecovery"),
  ];
  const sorted = (left: string[]) => [...left].sort();

  it('the same extra pair under "skip"', () => {
    const r = judge(
      [...report(E, "skip"), ...report(E, "skip")],
      report(E, "skip"),
      without("throw"),
    );
    expect(sorted(r.left)).toEqual(all(1));
    // Even in a case whose triggers hold "throw" (another strategy's), the
    // recovery record must say "throw".
    expect(
      judge(
        [...report(E, "skip"), ...report(E, "skip")],
        report(E, "skip"),
        THROW,
      ).left,
    ).toContain("missing onErrorRecovery");
  });

  it('the same extra pair under "retry-later"', () => {
    const r = judge(
      [...report(E, "retry-later"), ...report(E, "retry-later")],
      report(E, "retry-later"),
      without("throw"),
    );
    expect(sorted(r.left)).toEqual(all(1));
  });

  it("the same extra pair for a single (non-batch) resolver", () => {
    const single = report(singleError());
    expect(sorted(judge([...single, ...single], single, THROW).left)).toEqual(
      all(1),
    );
    expect(
      sorted(
        judge(
          [...single, ...single],
          single,
          without("batched", "batchWithResults", "batchFails", "batchAllFail"),
        ).left,
      ),
    ).toEqual(all(1));
  });

  it("a batch that is not the with-results form, or cannot fail", () => {
    expect(
      sorted(judge(twice, once, without("batchWithResults")).left),
    ).toEqual(all(1));
    expect(
      sorted(judge(twice, once, without("batchFails", "batchAllFail")).left),
    ).toEqual(all(1));
  });

  it("an extra pair with a different error", () => {
    // Another attempt's error, and another item's: 2.0 lacks them outright.
    for (const other of [
      batchError("a.rb 0.0 attempt 2"),
      batchError("a.rb 0.1 attempt 1", "0.1"),
    ]) {
      expect(
        sorted(judge([...once, ...report(other)], once, THROW).left),
      ).toEqual(all(1));
      // In the pairing form too: 1.35's record of the pair is not a second
      // report of anything.
      const next = report(singleError());
      const r = judge(
        [...once, ...report(other), ...next],
        [...once, ...next],
        THROW,
      );
      expect(r.used).toEqual([]);
      expect(r.left.length).toBeGreaterThan(0);
    }
  });

  it("a third report", () => {
    const r = judge([...twice, ...once], once, THROW);
    expect(sorted(r.left)).toEqual(all(2));
    expect(r.used).toEqual([]);
  });

  it("a report 2.0 lacks outright", () => {
    expect(sorted(judge(once, [], THROW).left)).toEqual(all(1));
  });

  it("the pairing form where 2.0's record is not 1.35's own unpaired record", () => {
    // 1.35 goes on to report r0's error; 2.0 reports r1's instead.
    const r = judge(
      [...twice, ...report(singleError(0))],
      [...once, ...report(singleError(1))],
      THROW,
    );
    expect(r.used).toEqual([]);
    expect(r.left.some((d) => d.startsWith("changed onError "))).toBe(true);
    expect(r.left.some((d) => d.startsWith("changed onErrorRecovery "))).toBe(
      true,
    );
    // The same id and resolver with another message is not that record.
    const forged = {
      $error: { ...singleError(0).$error, message: "a.r0 attempt 2" },
    };
    const f = judge(
      [...twice, ...report(singleError(0))],
      [...once, ...report(forged)],
      THROW,
    );
    expect(f.used).toEqual([]);
    expect(f.left.some((d) => d.startsWith("changed onError "))).toBe(true);
  });

  it("each unpaired record of 1.35's stands for one pair only", () => {
    // 1.35 reports E twice, then r0 once; 2.0 reports E once, then r0 twice.
    const next = report(singleError());
    const reference = caseOf([...twice, ...next]);
    const candidate = caseOf([...once, ...next, ...next]);
    const diffs = compareContract(reference, candidate, "v2");
    const form = reportedTwiceForm(diffs, reference, candidate);
    const owns = new Set([...form.values()].filter((m) => m !== null));
    expect(owns.size).toBeLessThanOrEqual(2);
    expect(
      explain(
        FUZZ_SCENARIO,
        markReportedTwice(diffs, reference, candidate),
        ROW,
        THROW,
        stepOps(reference),
      ).unexplained.length,
    ).toBeGreaterThan(0);
  });

  it("the pair class reads 1.35's record as a batch error and 2.0's as another error", () => {
    const pair = PAIR.secondReportOfBatch as NonNullable<(typeof PAIR)[string]>;
    const [e, r] = report(E) as [TraceEntry, TraceEntry];
    const [e0, r0] = report(singleError()) as [TraceEntry, TraceEntry];
    expect(pair(e as Json, e0 as Json)).toBe(true);
    expect(pair(r as Json, r0 as Json)).toBe(true);
    // A single run's record on 1.35's side, the same record twice, two
    // hooks, or two strategies: outside it.
    expect(pair(e0 as Json, e as Json)).toBe(false);
    expect(pair(e as Json, e as Json)).toBe(false);
    expect(pair(e as Json, r0 as Json)).toBe(false);
    expect(
      pair(r as Json, report(singleError(), "skip")[1] as unknown as Json),
    ).toBe(false);
  });

  it("the pairing entry reads 1.35's side by the missing entry", () => {
    const next = report(singleError());
    const reference = caseOf([...twice, ...next]);
    const candidate = caseOf([...once, ...next]);
    const pair = marked(reference, candidate).find(
      (d) => d.op === "changed" && d.kind === "onError",
    ) as Difference;
    const half = unpairedHalf(pair);
    expect(half.op).toBe("missing");
    expect(half.reportedTwice).toBe(true);
    // Without the missing entries in the list, no pairing entry covers.
    const alone = ALL.filter((d) => CHANGED.includes(d.id));
    expect(
      explain(
        FUZZ_SCENARIO,
        marked(reference, candidate),
        alone,
        THROW,
        stepOps(reference),
      ).used,
    ).toEqual([]);
  });
});
