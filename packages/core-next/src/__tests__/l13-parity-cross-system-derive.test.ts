/**
 * L13 principal review, parity: system A's reader reads system B's derivation
 * `d`, and A has its own derivation `d`. 1.35 records the dependency by name
 * (tracking.ts), and only a derivation read through its own system's view by
 * an outside reader is reported when it goes stale (derivations.ts:783–785,
 * collectInvalidated). So A's effect and constraint are not woken by A's own
 * `d` unless one of A's readers reads it; and A's derivation that read B's
 * `d` goes stale with A's `d` (derivations.ts:357). Same-name FACT reads are
 * left as they are (GATE-13.md, "For the owner"). Probe matrix:
 * ~/dev/directive-notes/l13fix/A/cross-matrix.mjs.
 */
import { describe, expect, it } from "vitest";
import { createModule } from "../api/core.js";
import { t } from "../api/schema-builders.js";
import { createSystem } from "../api/system.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function systems(
  reader: "effect" | "constraint" | "derivation",
  alsoOwnEffect = false,
) {
  const B: any = createSystem({
    module: createModule("b", {
      schema: {
        facts: { y: t.number() },
        derivations: { d: t.number() },
        events: {},
        requirements: {},
      },
      init: (f: any) => {
        f.y = 1;
      },
      derive: { d: (f: any) => f.y * 10 },
    } as any),
  });
  B.start();
  const runs: unknown[] = [];
  const read = () => {
    const v = B.derive.d;
    runs.push(v);
    return v;
  };
  const effects: Record<string, unknown> = {};
  if (reader === "effect") {
    effects.e = { run: () => void read() };
  }
  if (alsoOwnEffect) {
    effects.own = { run: (_f: any, _p: any, d: any) => void d.d };
  }
  const A: any = createSystem({
    module: createModule("a", {
      schema: {
        facts: { z: t.number(), other: t.number() },
        derivations:
          reader === "derivation"
            ? { d: t.number(), x: t.number() }
            : { d: t.number() },
        events: {},
        requirements: { R: {} },
      },
      init: (f: any) => {
        f.z = 70;
        f.other = 0;
      },
      derive:
        reader === "derivation"
          ? { d: (f: any) => f.z, x: () => read() }
          : { d: (f: any) => f.z },
      effects,
      constraints:
        reader === "constraint"
          ? {
              c: {
                when: () => {
                  read();
                  return false;
                },
                require: { type: "R" },
              },
            }
          : {},
      resolvers: { r: { requirement: "R", resolve: async () => {} } },
    } as any),
  });
  A.start();

  return { A, B, runs };
}

describe("a reader in A of B's derivation d, A having its own d (1.35)", () => {
  it.each(["effect", "constraint"] as const)(
    "the %s is not woken by A's own d, read or not",
    async (reader) => {
      const { A, B, runs } = systems(reader);
      await tick();
      A.facts.z = 71;
      await tick();
      A.derive.d;
      A.facts.z = 72;
      await tick();
      A.facts.other = 1;
      await tick();
      expect(runs).toEqual([10]);
      A.destroy();
      B.destroy();
    },
  );

  it.each(["effect", "constraint"] as const)(
    "the %s is woken by A's own d once another reader in A reads it",
    async (reader) => {
      const { A, B, runs } = systems(reader, true);
      await tick();
      A.facts.z = 71;
      await tick();
      A.facts.z = 72;
      await tick();
      expect(runs).toEqual([10, 10, 10]);
      A.destroy();
      B.destroy();
    },
  );

  it("a derivation goes stale with A's own d, while that one is live", async () => {
    const { A, B, runs } = systems("derivation");
    A.derive.x;
    A.facts.z = 71;
    await tick();
    A.derive.x;
    // A's d is stale and unread, so the next write stops at it.
    A.facts.z = 72;
    await tick();
    A.derive.x;
    expect(runs).toEqual([10, 10]);
    A.derive.d;
    A.facts.z = 73;
    await tick();
    A.derive.x;
    expect(runs).toEqual([10, 10, 10]);
    A.destroy();
    B.destroy();
  });
});
