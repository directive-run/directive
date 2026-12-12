// Row (ay)'s thrown form (nightly run 47541619149, seed 282449414, phase
// "across every layer", case 773; the owner's "Extend (ay), sign it
// (Recommended)", Jason, 2026-12-05).
//
// import(export()) turns a Date fact into an ISO string in the snapshot,
// so a later navigation's restore throws on both engines. 1.35's restore
// clears the pause in its finally even so; 2.0 keeps it (row (ay)). 1.35's
// next write then takes a snapshot 2.0 does not, and its goBack(1) throws
// again where 2.0, with one snapshot, does not move (or, in the second
// shrunk form, a forward(1) restores on 2.0 only). The entry
// `l13-fuzz-ay-hook-onSnapshot-missing-after-paused-throw` covers 1.35's
// snapshot of that write and ends the case, only after a paused
// navigation that threw on both engines (`afterPausedThrow`).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Difference } from "../compare.js";
import { engines } from "../engines.js";
import { type Features, featureOptions } from "../features.js";
import { type FuzzSpec, toScenario } from "../fuzz/model.js";
import type { TraceEntry } from "../record.js";
import { markAfterPausedThrow, runScenario } from "../scenario.js";

const ID = "l13-fuzz-ay-hook-onSnapshot-missing-after-paused-throw";
/** The three shrunk forms of case 773 (goBack; forward; forward in an L10 case). */
const SPECS = JSON.parse(
  readFileSync(
    new URL("./l13-ay-throw-while-paused.seed282449414.json", import.meta.url),
    "utf8",
  ),
) as FuzzSpec[];

/** The repro (directive-notes l13fix/fuzz1205-repro.mjs), on one engine. */
/** On core-next, `features` are its factories (diff/features.ts). */
async function repro(core: any, features: Features = {}): Promise<unknown[]> {
  const out: unknown[] = [];
  const { createModule, createSystem, t } = core;
  const mod = createModule("a", {
    schema: { facts: { n: t.number(), when: t.date() } },
    init: (f: any) => {
      f.n = 0;
      f.when = new Date(0);
    },
  });
  const sys = createSystem(
    featureOptions({ module: mod, history: true }, features),
  );
  sys.start();
  await new Promise((r) => setTimeout(r, 0));
  const h = sys.history;
  const st = (tag: string) =>
    out.push([
      tag,
      h.snapshots.map((s: any) => s.id),
      h.currentIndex,
      h.isPaused,
    ]);
  const tryIt = (tag: string, fn: () => void) => {
    try {
      fn();
      st(tag);
    } catch (error) {
      out.push([tag, "threw", (error as Error).message.includes("when")]);
      st(`${tag} (after throw)`);
    }
  };
  h.import(h.export());
  h.pause();
  tryIt("goTo while paused", () => h.goTo(h.snapshots[0].id));
  sys.facts.n = 1;
  await new Promise((r) => setTimeout(r, 0));
  st("after write");
  tryIt("goBack(1)", () => h.goBack(1));
  sys.destroy?.();

  return out;
}

describe("row (ay): a navigation that throws while paused", () => {
  it("pins 1.35 and 2.0 on the repro", async () => {
    const byName = new Map(engines().map((e) => [e.name, e]));
    const v1 = await repro(await (byName.get("v1") as any).load());
    expect(v1).toEqual([
      ["goTo while paused", "threw", true],
      ["goTo while paused (after throw)", [1], 0, false],
      ["after write", [1, 2], 1, false],
      ["goBack(1)", "threw", true],
      // 1.35 moves its index before the restore throws.
      ["goBack(1) (after throw)", [1, 2], 0, false],
    ]);
    const two = byName.get("v2");
    if (two !== undefined) {
      expect(await repro(await two.load(), await two.loadFeatures())).toEqual([
        ["goTo while paused", "threw", true],
        ["goTo while paused (after throw)", [1], 0, true],
        ["after write", [1], 0, true],
        ["goBack(1)", [1], 0, true],
      ]);
    }
  });

  const passesByEntry = async (n: number) => {
    const result = await runScenario(toScenario(SPECS[n] as FuzzSpec));
    expect(result.unexplained).toEqual([]);
    expect(result.ok).toBe(true);
    if (engines().some((e) => e.name === "v2")) {
      expect(result.used).toContain(ID);
    }
  };
  const coversNothing = async (n: number) => {
    // Without the roundtrip the Date fact stays a Date and no restore
    // throws, so nothing is marked and the row's other entries decide.
    const quiet = {
      ...(SPECS[n] as FuzzSpec),
      steps: (SPECS[n] as FuzzSpec).steps.filter((s) => s.op !== "roundtrip"),
    } as FuzzSpec;
    const result = await runScenario(toScenario(quiet));
    expect(result.used).not.toContain(ID);
    expect(result.differences.some((d) => d.afterPausedThrow === true)).toBe(
      false,
    );
  };

  it("seed 282449414's case, shrunk form 1, passes by the entry", () =>
    passesByEntry(0));
  it("shrunk form 1 without the import: the entry covers nothing", () =>
    coversNothing(0));
  it("seed 282449414's case, shrunk form 2, passes by the entry", () =>
    passesByEntry(1));
  it("shrunk form 2 without the import: the entry covers nothing", () =>
    coversNothing(1));
  it("seed 282449414's case, shrunk form 3, passes by the entry", () =>
    passesByEntry(2));
  it("shrunk form 3 without the import: the entry covers nothing", () =>
    coversNothing(2));
});

describe("markAfterPausedThrow", () => {
  // History steps run as `run` steps labelled with the step (model.ts);
  // destroy, twin and restore are steps of their own.
  const step = (i: number, op: string): TraceEntry =>
    ({
      k: "step",
      i,
      step: ["destroy", "twin", "restore"].includes(op)
        ? { op }
        : { op: "run", label: JSON.stringify({ op }) },
    }) as TraceEntry;
  const threw = (i: number): TraceEntry =>
    ({ k: "threw", where: `step ${i}`, error: "x" }) as TraceEntry;
  const diff = (s: number): Difference =>
    ({
      engine: "v2",
      stream: "external",
      kind: "history",
      step: s,
      phase: "sync",
      op: "extra",
      at: { candidate: 0 },
    }) as unknown as Difference;
  const marked = (
    reference: TraceEntry[],
    candidate: TraceEntry[],
    at: number,
  ) =>
    markAfterPausedThrow([diff(at)], reference, candidate)[0]
      ?.afterPausedThrow === true;
  const paused = [step(1, "pause"), step(2, "goTo"), threw(2), step(3, "back")];

  it("marks a later step after a paused navigation that threw on both", () => {
    expect(marked(paused, paused, 3)).toBe(true);
  });
  it("marks nothing at the navigation's own step or before it", () => {
    expect(marked(paused, paused, 2)).toBe(false);
    expect(marked(paused, paused, 1)).toBe(false);
  });
  it("marks nothing when the navigation did not throw", () => {
    const quiet = [step(1, "pause"), step(2, "goTo"), step(3, "back")];
    expect(marked(quiet, quiet, 3)).toBe(false);
  });
  it("marks nothing when it threw on one engine only", () => {
    const quiet = [step(1, "pause"), step(2, "goTo"), step(3, "back")];
    expect(marked(paused, quiet, 3)).toBe(false);
    expect(marked(quiet, paused, 3)).toBe(false);
  });
  it("marks nothing when the throw was not under a pause", () => {
    const open = [step(1, "goTo"), threw(1), step(2, "back")];
    const resumed = [
      step(1, "pause"),
      step(2, "resume"),
      step(3, "goTo"),
      threw(3),
      step(4, "back"),
    ];
    expect(marked(open, open, 2)).toBe(false);
    expect(marked(resumed, resumed, 4)).toBe(false);
  });
  it("marks nothing from a resume, destroy, twin or restore on", () => {
    for (const op of ["resume", "destroy", "twin", "restore"]) {
      const t = [...paused, step(4, op), step(5, "back")];
      expect(marked(t, t, 4)).toBe(false);
      expect(marked(t, t, 5)).toBe(false);
    }
  });
});
