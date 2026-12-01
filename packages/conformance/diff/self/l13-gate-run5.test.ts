// The L13 gate's finish (GATE-13.md, run 5): run 4's two long-seed stops,
// both knock-ons of approved row (bx) (a watch that includes facts also
// hears those facts on 2.0), signed in their own narrow forms on the
// owner's instruction ("Sign both, merge on short seeds (Recommended)",
// 2026-11-30).
//
// Long seed 1, test 1,302: 2.0's extra read computes, and so tracks again,
// a derivation that is stale on 1.35. The next batch invalidates it on 2.0
// before the derivation both engines invalidate. The `staleLed` entries
// cover the pair the comparison makes of the two and 2.0's own
// invalidation of 1.35's derivation later in the same run.
//
// Long seed 24301, test 1,261: 2.0's extra read reports one more group of
// errors with one message (d0, d0, d1), and the comparison pairs the
// reports one place apart, both ways. The `swapOf` entries cover the pair
// the repaired-pairing entries cannot reach, only as the other half of a
// swap those entries cover.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Difference, compareContract } from "../compare.js";
import type { Json } from "../normalize.js";
import type { TraceEntry } from "../record.js";
import {
  type Divergence,
  FUZZ_SCENARIO,
  covers,
  explain,
  fileMoves,
  markStale,
  markStaleLed,
  readDivergences,
  stepOps,
} from "../scenario.js";

const ALL = readDivergences();
const LED_IDS = [
  "l13-fuzz-bx-hook-onDerivationInvalidate-stale-led-changed",
  "l13-fuzz-bx-hook-onDerivationInvalidate-stale-led-extra",
];
const SWAP_IDS = [
  "l13-fuzz-bx-hook-onError-swapped-changed",
  "l13-fuzz-bx-hook-onErrorRecovery-swapped-changed",
];
const ROW_BX = ALL.filter((d) => d.group === "row-bx");
const byId = (id: string) => ALL.find((d) => d.id === id) as Divergence;
const ON = ["watchIncludesFacts"];

const hook = (name: string, ...args: Json[]) =>
  ({ k: "hook", hook: name, args }) as TraceEntry;
const observe = (event: Json) => ({ k: "observe", event }) as TraceEntry;
const run = (i: number, label: string, records: TraceEntry[]): TraceEntry[] => [
  { k: "step", i, step: { op: "run", label } } as TraceEntry,
  ...records,
  { k: "async", i } as TraceEntry,
];
const marked = (reference: TraceEntry[], candidate: TraceEntry[]) =>
  markStaleLed(
    markStale(compareContract(reference, candidate, "v2"), reference),
    reference,
    candidate,
  );
const brief = (d: Difference) => `${d.op} ${d.stream} ${d.kind} ${d.step}`;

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
    .unexplained.map(brief)
    .sort();
};

describe("the run-5 entries are signed on the owner's instruction", () => {
  it("four entries, each quoting the answer and row (bx)'s approval", () => {
    for (const id of [...LED_IDS, ...SWAP_IDS]) {
      const d = byId(id);
      expect(d.reason).toContain("the L13 gate's finish, run 5");
      expect(d.reason).toContain(
        'he answered "Sign both, merge on short seeds (Recommended)" (2026-11-30)',
      );
      expect(d.reason).toContain(
        '"Yes, widen (bx) to its knock-on effects (Recommended)" (2026-11-22)',
      );
      expect(d).toMatchObject({
        approvedBy: "Jason Comes",
        date: "2026-11-30",
        engine: "v2",
        scenario: "fuzz",
        stream: "hook",
        when: ["watchIncludesFacts"],
        group: "row-bx",
      });
      expect(d.ends).toBeUndefined();
    }
    expect(byId(LED_IDS[0] as string)).toMatchObject({
      op: "changed",
      path: "args[0]",
      staleLed: true,
    });
    expect(byId(LED_IDS[1] as string)).toMatchObject({
      op: "extra",
      staleLed: true,
      requires: { kind: "onDerivationInvalidate", op: "changed" },
    });
    for (const hookName of ["onError", "onErrorRecovery"]) {
      expect(
        byId(`l13-fuzz-bx-hook-${hookName}-swapped-changed`),
      ).toMatchObject({
        kind: hookName,
        op: "changed",
        path: "args[0].$error.sourceId",
        swapOf: [
          `l12-fuzz-bx-hook-${hookName}-repaired-changed`,
          "l12-fuzz-bx-console-warn-distributable-skip-extra",
        ],
      });
    }
  });

  it("no other entry reads the two fields", () => {
    expect(
      ALL.filter((d) => d.staleLed !== undefined).map((d) => d.id),
    ).toEqual(LED_IDS);
    expect(ALL.filter((d) => d.swapOf !== undefined).map((d) => d.id)).toEqual(
      SWAP_IDS,
    );
  });
});

describe("row (bx): a run of invalidations 2.0 opens with a derivation stale on 1.35", () => {
  const compute = (id: string): TraceEntry[] => [
    hook("onDerivationCompute", id, false, ["f0"]),
    observe({ id, type: "derivation.compute", value: false }),
  ];
  const invalidate = (id: string) => hook("onDerivationInvalidate", id);
  const batch = hook("onFactsBatch", [
    { key: "f1", origin: "authored", prev: 5, type: "set", value: 1 },
  ]);
  // Step 0 computes the derivations in `fresh` on both engines; d1 and d2
  // never compute, so on 1.35 they are stale. Step 1 is the batch: 1.35
  // invalidates d0, and 2.0 the ids in `engine`.
  const traces = (fresh: string[], engine: string[]) => {
    const start = run(0, "start", fresh.flatMap(compute));

    return {
      reference: [...start, ...run(1, "batch", [invalidate("d0"), batch])],
      candidate: [
        ...start,
        ...run(1, "batch", [...engine.map(invalidate), batch]),
      ],
    };
  };
  const INVALIDATE = "hook onDerivationInvalidate 1";

  it("the seed-1 form passes: d1, d2 (stale on 1.35), then d0", () => {
    const { reference, candidate } = traces(["d0"], ["d1", "d2", "d0"]);
    const diffs = marked(reference, candidate);
    expect(
      diffs.filter((d) => d.staleLed === true).map((d) => [d.op, d.path]),
    ).toEqual([
      ["changed", "args[0]"],
      ["extra", undefined],
    ]);
    expect(left(reference, candidate, ROW_BX, ON)).toEqual([]);
  });

  it("with no fact-including watch it fails", () => {
    const { reference, candidate } = traces(["d0"], ["d1", "d2", "d0"]);
    expect(left(reference, candidate, ROW_BX, ["distributableWatch"])).toEqual([
      `changed ${INVALIDATE}`,
      `extra ${INVALIDATE}`,
      `extra ${INVALIDATE}`,
    ]);
  });

  it("with a 2.0 id that is not stale on 1.35 it fails", () => {
    const { reference, candidate } = traces(["d0", "d1"], ["d1", "d0"]);
    expect(marked(reference, candidate).some((d) => d.staleLed)).toBe(false);
    expect(left(reference, candidate, ROW_BX, ON)).toEqual([
      `changed ${INVALIDATE}`,
      `extra ${INVALIDATE}`,
    ]);
  });

  it("an extra invalidation of a different id fails, and so does its pair", () => {
    // 2.0 never invalidates d0, the derivation 1.35 invalidates.
    const { reference, candidate } = traces(["d0", "d3"], ["d1", "d3"]);
    expect(marked(reference, candidate).some((d) => d.staleLed)).toBe(false);
    expect(left(reference, candidate, ROW_BX, ON)).toEqual([
      `changed ${INVALIDATE}`,
      `extra ${INVALIDATE}`,
    ]);
  });

  it("the pair alone, with no later invalidation of 1.35's id, fails", () => {
    const { reference, candidate } = traces(["d0"], ["d1"]);
    expect(left(reference, candidate, ROW_BX, ON)).toEqual([
      `changed ${INVALIDATE}`,
    ]);
  });

  it("the extra record without the pair fails", () => {
    // 2.0 invalidates d0 twice: the first pairs with 1.35's, no pair differs.
    const { reference, candidate } = traces(["d0"], ["d0", "d0"]);
    expect(marked(reference, candidate).some((d) => d.staleLed)).toBe(false);
    expect(left(reference, candidate, ROW_BX, ON)).toEqual([
      `extra ${INVALIDATE}`,
    ]);
  });

  it("the extra entry needs the pair in the case (requires), whatever its mark", () => {
    const { reference, candidate } = traces(["d0"], ["d1", "d2", "d0"]);
    const steps = stepOps(reference);
    const diffs = marked(reference, candidate);
    const extra = diffs.find(
      (d) => d.op === "extra" && d.staleLed === true,
    ) as Difference;
    const entry = byId(LED_IDS[1] as string);
    expect(covers(entry, FUZZ_SCENARIO, extra, ON, steps, diffs, ALL)).toBe(
      true,
    );
    expect(
      covers(
        entry,
        FUZZ_SCENARIO,
        extra,
        ON,
        steps,
        diffs.filter((d) => d.op !== "changed"),
        ALL,
      ),
    ).toBe(false);
  });
});

describe("row (bx): the other half of a swap of error reports around the extra read", () => {
  const MESSAGE = "a.d0 throws at 6";
  const error = (
    id: string,
    message = MESSAGE,
    source = "derivation",
  ): Json => ({
    $error: {
      name: "DirectiveError",
      message,
      context: { $undefined: true },
      recoverable: true,
      source,
      sourceId: id,
    },
  });
  // Long seed 24301, test 1,261, as both engines recorded it, up to the end
  // of the step that writes f1 = 6 (step 7): the replay of
  // l13gate/r4/stops/r4deep24301.json. The pairing depends on the whole
  // case before it, so the records are the seed's own.
  const { reference, candidate } = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("./l13-gate-run5.seed24301.json", import.meta.url)),
      "utf8",
    ),
  ) as { reference: TraceEntry[]; candidate: TraceEntry[] };
  const CASE = [
    "navigated",
    "replayedOrImported",
    "distributableWatch",
    "watchIncludesFacts",
  ];
  const steps = stepOps(reference);
  const diffs = marked(reference, candidate);
  const sourceIds = (d: Difference) =>
    `${d.kind} ${d.reference}>${d.candidate}`;
  const pairs = diffs.filter(
    (d) => d.op === "changed" && d.path === "args[0].$error.sourceId",
  );
  const swappedPair = (kind: string) =>
    pairs.find(
      (d) => d.kind === kind && d.reference === "d1" && d.candidate === "d0",
    ) as Difference;
  const entryOf = (kind: string) =>
    byId(`l13-fuzz-bx-hook-${kind}-swapped-changed`);
  const coversWith = (
    kind: string,
    d: Difference,
    context: readonly Difference[],
    triggers: string[] = ON,
  ) => covers(entryOf(kind), FUZZ_SCENARIO, d, triggers, steps, context, ALL);

  it("the comparison pairs the reports both ways, as in the seed", () => {
    expect([...new Set(pairs.map(sourceIds))].sort()).toEqual([
      "onError d0>d1",
      "onError d1>d0",
      "onErrorRecovery d0>d1",
      "onErrorRecovery d1>d0",
    ]);
  });

  it("the seed-24301 form passes, and fails without the new entries", () => {
    expect(left(reference, candidate, ALL, CASE)).toEqual([]);
    expect(
      left(
        reference,
        candidate,
        ALL.filter((d) => !SWAP_IDS.includes(d.id)),
        CASE,
      ),
    ).toEqual(["changed hook onError 7", "changed hook onErrorRecovery 7"]);
  });

  const otherHalf = (kind: string) => {
    const d = swappedPair(kind);
    expect(coversWith(kind, d, diffs)).toBe(true);
    // No fact-including watch.
    expect(coversWith(kind, d, diffs, ["distributableWatch"])).toBe(false);
    // No opposite pair of that kind in the step.
    expect(
      coversWith(
        kind,
        d,
        diffs.filter(
          (x) =>
            !(x.op === "changed" && x.kind === kind && x.reference === "d0"),
        ),
      ),
    ).toBe(false);
    // The opposite pair in another step.
    expect(
      coversWith(
        kind,
        d,
        diffs.map((x) =>
          x.op === "changed" && x.kind === kind && x.reference === "d0"
            ? { ...x, step: x.step + 1 }
            : x,
        ),
      ),
    ).toBe(false);
    // An opposite pair no listed entry covers: 2.0 made no unpaired
    // extra report equal to its 1.35 half.
    expect(
      coversWith(
        kind,
        d,
        diffs.filter((x) => !(x.op === "extra" && x.kind === kind)),
      ),
    ).toBe(false);
    // No extra-read warning.
    expect(
      coversWith(
        kind,
        d,
        diffs.filter((x) => x.stream !== "console"),
      ),
    ).toBe(false);
    // Another error source, and a different message.
    const rest = kind === "onErrorRecovery" ? ["skip"] : [];
    const withRecords = (record: Json, candidateRecord: Json): Difference => ({
      ...d,
      record: { k: "hook", hook: kind, args: [record, ...rest] },
      candidateRecord: {
        k: "hook",
        hook: kind,
        args: [candidateRecord, ...rest],
      },
    });
    expect(coversWith(kind, withRecords(error("d1"), error("d0")), diffs)).toBe(
      true,
    );
    expect(
      coversWith(
        kind,
        withRecords(
          error("d1", MESSAGE, "resolver"),
          error("d0", MESSAGE, "resolver"),
        ),
        diffs,
      ),
    ).toBe(false);
    expect(
      coversWith(
        kind,
        withRecords(error("d1"), error("d0", "a.d1 throws at 2")),
        diffs,
      ),
    ).toBe(false);
  };
  it("onError: only as a swap's other half", () => {
    otherHalf("onError");
  });
  it("onErrorRecovery: only as a swap's other half", () => {
    otherHalf("onErrorRecovery");
  });

  it("a swapped entry never counts as the opposite pair's cover", () => {
    // With the repaired-pairing entries gone, the two halves cannot excuse
    // each other.
    const entries = ALL.filter((d) => !d.id.includes("-repaired-changed"));
    expect(
      left(reference, candidate, entries, CASE).filter((x) =>
        x.startsWith("changed hook onError"),
      ).length,
    ).toBeGreaterThanOrEqual(4);
  });
});
