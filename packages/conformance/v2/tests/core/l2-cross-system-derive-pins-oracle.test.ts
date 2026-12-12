// Ported from packages/core/src/core/__tests__/l2-cross-system-derive-pins-oracle.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, createSystem, t } from "@directive-run/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// L13 principal review, parity: system A's effect, constraint `when` or
// derivation reads system B's derivation `d`. 1.35 keys a derivation read by
// name, so when A owns a derivation also named `d`, the read links the
// reader to A's own `d`:
// - an effect or a constraint runs once at start and not again when A's own
//   `d` input is written (unless another effect of A reads A's own `d`, in
//   which case it runs once per write);
// - a derivation reading B.derive.d re-computes when A's own `d` changes
//   (once if A's own `d` was not read after the first write, every time if
//   it was).
// Writing B's real input re-runs nothing (no cross-system tracking). Reads of
// B's facts are an open row and are not pinned here.

type Any = any;
type Reader = "effect" | "constraint" | "derivation";
type OwnRead = "never" | "before" | "by-effect" | "after";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function counts(
  reader: Reader,
  own: boolean,
  ownRead: OwnRead,
): Promise<{ steps: number[]; values: number[] }> {
  const B = createSystem({
    module: createModule("b", {
      schema: {
        facts: { y: t.number() },
        derivations: { d: t.number() },
        events: {},
        requirements: {},
      },
      init: (facts: Any) => {
        facts.y = 1;
      },
      derive: { d: (facts: Any) => facts.y * 10 },
    }),
  }) as Any;
  B.start();

  const runs: number[] = [];
  const readB = () => B.derive.d as number;
  const derivations: Any = {};
  const derive: Any = {};
  if (own) {
    derivations.d = t.number();
    derive.d = (facts: Any) => facts.z;
  }
  if (reader === "derivation") {
    derivations.x = t.number();
    derive.x = () => {
      const value = readB();
      runs.push(value);

      return value;
    };
  }
  const effects: Any = {};
  if (reader === "effect") {
    effects.e = {
      run: () => {
        runs.push(readB());
      },
    };
  }
  if (ownRead === "by-effect") {
    effects.own = {
      run: (_facts: Any, _prev: Any, derived: Any) => {
        derived.d;
      },
    };
  }
  const constraints: Any =
    reader === "constraint"
      ? {
          c: {
            when: () => {
              runs.push(readB());

              return false;
            },
            require: { type: "R" },
          },
        }
      : {};

  // TODO(directive-2): `constraints` is not an object literal the codemod can read; if it uses constraint data `when`, the system needs `predicates: predicates()` from "@directive-run/core/predicates"
  const A = createSystem({
    module: createModule("a", {
      schema: {
        facts: { z: t.number(), other: t.number() },
        derivations,
        events: {},
        requirements: { R: {} },
      },
      init: (facts: Any) => {
        facts.z = 70;
        facts.other = 0;
      },
      derive,
      effects,
      constraints,
      resolvers: { r: { requirement: "R", resolve: async () => {} } },
    } as Any),
  }) as Any;
  A.start();
  await wait(6);

  const steps: number[] = [];
  const step = async (write: () => void) => {
    write();
    await wait(6);
    if (reader === "derivation") {
      A.derive.x;
    }
    steps.push(runs.length);
  };

  if (reader === "derivation") {
    A.derive.x;
  }
  steps.push(runs.length);
  if (ownRead === "before") {
    A.derive.d;
  }
  if (own) {
    await step(() => {
      A.facts.z = 71;
    });
  }
  if (ownRead === "after") {
    A.derive.d;
  }
  if (own) {
    await step(() => {
      A.facts.z = 72;
    });
  }
  await step(() => {
    A.facts.other = 1;
  });
  await step(() => {
    B.facts.y = 2;
  });

  A.destroy();
  B.destroy();

  return { steps, values: runs };
}

describe("a read of another system's derivation (L13 parity)", () => {
  // steps: start, A's own d input written, written again, an unrelated
  // fact, B's real input.
  it.each([
    ["effect", "never", [1, 1, 1, 1, 1]],
    ["effect", "before", [1, 1, 1, 1, 1]],
    ["effect", "after", [1, 1, 1, 1, 1]],
    ["effect", "by-effect", [1, 2, 3, 3, 3]],
    ["constraint", "never", [1, 1, 1, 1, 1]],
    ["constraint", "before", [1, 1, 1, 1, 1]],
    ["constraint", "after", [1, 1, 1, 1, 1]],
    ["constraint", "by-effect", [1, 2, 3, 3, 3]],
    ["derivation", "never", [1, 2, 2, 2, 2]],
    ["derivation", "before", [1, 2, 2, 2, 2]],
    ["derivation", "after", [1, 2, 3, 3, 3]],
    ["derivation", "by-effect", [1, 2, 3, 3, 3]],
  ] as const)(
    "a %s reading B.derive.d, A owning its own d (A's d read: %s)",
    async (reader, ownRead, expected) => {
      const { steps, values } = await counts(reader, true, ownRead);

      expect(steps).toEqual(expected);
      expect(values.every((value) => value === 10)).toBe(true);
    },
  );

  it.each(["effect", "constraint", "derivation"] as const)(
    "a %s reading B.derive.d, A with no d of its own, runs once",
    async (reader) => {
      const { steps, values } = await counts(reader, false, "never");

      expect(steps).toEqual([1, 1, 1]);
      expect(values).toEqual([10]);
    },
  );
});
