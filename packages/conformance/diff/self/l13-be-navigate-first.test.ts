// Row (be) where the navigate call is the first difference (nightly seed
// 282449414, phase "across every layer", case 2056; row (be) approved by
// the owner, "Approve all as recommended (Recommended)", 2026-11-10).
//
// Three snapshots (f0 0, 0, 4), a changeset over the last two, then
// `back 2` from the changeset's end: 1.35 lands on the changeset's start
// (index 1), 2.0 takes the changeset as one step and one more (index 0).
// The two landing snapshots hold the same facts, so the restore batches
// are equal and the first difference is onHistoryNavigate's `args[1]`.
// The second spec is its `across` twin: five snapshots, a changeset over
// 2 to 4, `back 2` from 5; 1.35 lands inside (index 2), 2.0 on the start
// (index 1), and snapshots 2 and 3 hold the same facts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Difference } from "../compare.js";
import { engines } from "../engines.js";
import { type Features, featureOptions } from "../features.js";
import { type FuzzSpec, toScenario } from "../fuzz/model.js";
import type { TraceEntry } from "../record.js";
import { markAcrossChangeset, runScenario } from "../scenario.js";

const FROM_END =
  "l13-fuzz-be-hook-onHistoryNavigate-changed-back-from-changeset-end";
const ACROSS =
  "l13-fuzz-be-hook-onHistoryNavigate-changed-back-across-changeset";
const [CASE_2056, TWIN] = JSON.parse(
  readFileSync(
    new URL("./l13-be-navigate-first.seed282449414.json", import.meta.url),
    "utf8",
  ),
) as [FuzzSpec, FuzzSpec];
const hasV2 = () => engines().some((e) => e.name === "v2");

/** The repro (scratch fz2056-repro.mjs), on one engine: ids, index, n. */
/** On core-next, `features` are its factories (diff/features.ts). */
async function repro(core: any, features: Features = {}): Promise<unknown> {
  const { createModule, createSystem, t } = core;
  const m = createModule("m", {
    schema: {
      facts: { n: t.number() },
      derivations: {},
      events: {},
      requirements: {},
    },
    init: (f: any) => {
      f.n = 0;
    },
  });
  const s = createSystem(
    featureOptions({ module: m, history: { maxSnapshots: 3 } }, features),
  );
  s.start();
  await s.settle();
  s.facts.n = 2;
  s.facts.n = 0;
  await s.settle();
  s.history.beginChangeset("c");
  s.facts.n = 4;
  await s.settle();
  s.history.endChangeset();
  s.history.goBack(2);
  const out = {
    ids: s.history.snapshots.map((x: any) => x.id),
    index: s.history.currentIndex,
    n: s.facts.n,
  };
  s.destroy?.();

  return out;
}

describe("row (be): the navigate call as the first difference", () => {
  it("pins 1.35 and 2.0 on the repro", async () => {
    const byName = new Map(engines().map((e) => [e.name, e]));
    expect(await repro(await (byName.get("v1") as any).load())).toEqual({
      ids: [1, 2, 3],
      index: 1,
      n: 0,
    });
    const two = byName.get("v2");
    if (two !== undefined) {
      expect(await repro(await two.load(), await two.loadFeatures())).toEqual({
        ids: [1, 2, 3],
        index: 0,
        n: 0,
      });
    }
  });

  const passesByEntry = async (spec: FuzzSpec, id: string) => {
    const result = await runScenario(toScenario(spec));
    expect(result.unexplained).toEqual([]);
    expect(result.ok).toBe(true);
    if (hasV2()) {
      expect(result.used).toContain(id);
    }
  };
  it("case 2056 (from the changeset's end) passes by the entry", () =>
    passesByEntry(CASE_2056, FROM_END));
  it("its across twin passes by the entry", () => passesByEntry(TWIN, ACROSS));

  it("a back that does not cross a changeset marks nothing", async () => {
    for (const spec of [CASE_2056, TWIN]) {
      const plain = {
        ...spec,
        steps: spec.steps.filter((s) => s.op !== "begin" && s.op !== "end"),
      } as FuzzSpec;
      const result = await runScenario(toScenario(plain));
      expect(result.used).not.toContain(FROM_END);
      expect(result.used).not.toContain(ACROSS);
      expect(
        result.differences.some(
          (d) => d.fromChangesetEnd === true || d.acrossChangeset === true,
        ),
      ).toBe(false);
    }
  });
});

describe("markAcrossChangeset on a navigate difference", () => {
  /** 1.35's trace of `spec`, and a copy as an engine whose `back` lands on `to`, with its restore batch's value replaced by `value`. */
  async function traces(
    spec: FuzzSpec,
    to: number,
    value?: number,
  ): Promise<[TraceEntry[], TraceEntry[], Difference]> {
    const { reference } = (
      await runScenario(toScenario(spec), { candidates: [] })
    ).traces;
    const candidate = structuredClone(reference);
    const at = candidate.findIndex(
      (e) => e.k === "hook" && e.hook === "onHistoryNavigate",
    );
    const nav = candidate[at] as { args: number[] };
    const from = nav.args[0] as number;
    const was = nav.args[1] as number;
    nav.args = [from, to];
    const h = candidate[at + 1] as unknown as {
      data: [string, { index: number }];
    };
    h.data[1].index = to;
    if (value !== undefined) {
      const batch = candidate
        .slice(0, at)
        .reverse()
        .find(
          (e) => e.k === "hook" && e.hook === "onFactsBatch",
        ) as unknown as {
        args: [{ value: number }[]];
      };
      (batch.args[0][0] as { value: number }).value = value;
    }
    const d = {
      engine: "v2",
      stream: "hook",
      kind: "onHistoryNavigate",
      step: 0,
      phase: "sync",
      op: "changed",
      path: "args[1]",
      reference: was,
      candidate: to,
      at: { reference: at, candidate: at },
    } as unknown as Difference;

    return [reference, candidate, d];
  }
  const mark = ([reference, candidate, d]: [
    TraceEntry[],
    TraceEntry[],
    Difference,
  ]) => markAcrossChangeset([d], reference, candidate)[0] as Difference;

  it("marks the landing the rule predicts", async () => {
    expect(mark(await traces(CASE_2056, 0)).fromChangesetEnd).toBe(true);
    expect(mark(await traces(TWIN, 1)).acrossChangeset).toBe(true);
  });
  it("marks no landing the rule does not predict", async () => {
    const twin = mark(await traces(TWIN, 0));
    expect(twin.acrossChangeset).toBeUndefined();
    expect(twin.fromChangesetEnd).toBeUndefined();
  });
  it("marks no predicted landing whose restore leaves a wrong fact", async () => {
    const wrong = mark(await traces(CASE_2056, 0, 9));
    expect(wrong.fromChangesetEnd).toBeUndefined();
    expect(mark(await traces(TWIN, 1, 9)).acrossChangeset).toBeUndefined();
  });
  it("marks no other path of the navigate call", async () => {
    const t = await traces(CASE_2056, 0);
    (t[2] as { path: string }).path = "args[0]";
    expect(mark(t).fromChangesetEnd).toBeUndefined();
  });
});
