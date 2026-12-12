// Ported from packages/core/src/core/__tests__/l13-selector-tracking-pins-oracle.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, createSystem, t } from "@directive-run/core";
import { runTrackedSelector } from "@directive-run/core/adapter-utils";
import { createTestSystem } from "@directive-run/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

// The L13 gate's pins for 1.35 behaviour the L13 reviews found unpinned:
// which keys `runTrackedSelector` reports for a copy or wrapper of a system,
// for reads of `system.derive` made outside the selector's proxy, inside a
// derivation and across two systems; and that the one shared tracker keeps
// each system's reads apart when a second system is created, written or
// throws inside a derivation, a constraint's `when` or a resolver. Each
// value is 1.35's (the L13b probes, ~/dev/directive-notes/l13b/probes), and
// 2.0 must give the same. Not pinned here, on purpose (GATE-13, "For the
// owner"): two systems with a fact of the same name, and
// `'toString' in system.derive`.

type Any = any;

/** 1.35's values, by case. */
const P: Any = {
  copies: {
    system: {
      value: 6,
      factKeys: ["n", "<1F>double"],
      deriveKeys: ["double"],
    },
    spread: {
      value: 6,
      factKeys: ["n", "<1F>double"],
      deriveKeys: ["double"],
    },
    objectCreate: {
      value: 6,
      factKeys: ["n", "<1F>double"],
      deriveKeys: ["double"],
    },
    proxy: {
      value: 6,
      factKeys: ["n", "<1F>double"],
      deriveKeys: ["double"],
    },
    assign: {
      value: 2,
      factKeys: ["n"],
      deriveKeys: [],
    },
  },
  testSystem: {
    proxy: {
      value: 6,
      factKeys: ["n", "<1F>double"],
      deriveKeys: ["double"],
    },
    closure: {
      value: 11,
      factKeys: ["other", "<1F>double"],
      deriveKeys: [],
    },
  },
  derive: {
    derive: {
      value: 4,
      factKeys: ["<1F>double"],
      deriveKeys: [],
    },
    read: {
      value: 4,
      factKeys: ["<1F>double"],
      deriveKeys: [],
    },
    in: {
      value: [true, false],
      factKeys: [],
      deriveKeys: [],
    },
    unknown: {
      factKeys: [],
      deriveKeys: [],
    },
    keys: {
      value: ["double"],
      factKeys: [],
      deriveKeys: [],
    },
  },
  inDerivation: {
    first: 11,
    afterB: 11,
    afterA: 22,
    computes: 2,
    inner: {
      value: 20,
      factKeys: ["b"],
      deriveKeys: [],
    },
    selector: {
      value: 22,
      factKeys: ["<1F>outer"],
      deriveKeys: ["outer"],
    },
  },
  twoSystems: {
    both: {
      value: 12,
      factKeys: ["other", "y"],
      deriveKeys: [],
    },
    derivation: {
      value: 17,
      factKeys: ["other", "<1F>yy"],
      deriveKeys: [],
    },
    otherOnly: {
      value: 5,
      factKeys: ["y"],
      deriveKeys: [],
    },
  },
  createdInDerivation: {
    log: [16, 1, 16, 1, 17, 2],
    selector: {
      value: 19,
      factKeys: ["<1F>outer", "b"],
      deriveKeys: ["outer"],
    },
  },
  createdInWhen: {
    log: [1, 1, 2],
    seen: [15, 15],
  },
  createdInResolver: {
    b: 18,
    go: false,
    seen: [5, 10, 18],
  },
  nestedFlushInDerivation: {
    values: [21, 1, 41, 2, 41, 2, 62, 3],
    log: [
      "compute",
      ["subscribe yy", 20, 100],
      ["watch y", 10, 100],
      "wrote",
      "compute",
      ["subscribe yy", 40, 200],
      ["watch y", 20, 200],
      "wrote",
      "compute",
      ["subscribe yy", 60, 200],
      ["watch y", 30, 200],
      "wrote",
    ],
  },
  nestedFlushInWhen: {
    counts: [1, 2, 2, 3],
    log: [
      ["subscribe yy", 20, 100],
      ["subscribe yy", 40, 200],
      ["subscribe yy", 60, 200],
    ],
  },
  throwingNestedListener: {
    values: [
      [2, "nothing thrown"],
      1,
      [2, "nothing thrown"],
      1,
      [3, "nothing thrown"],
      2,
      [4, "nothing thrown"],
      3,
    ],
    heard: 1,
    selector: {
      value: 2,
      factKeys: ["c"],
      deriveKeys: [],
    },
  },
  synchronousListener: {
    heard: [[10, 5, 10]],
    during: {
      value: 11,
      factKeys: ["<1F>double", "y", "<1F>yy", "z"],
      deriveKeys: ["yy"],
    },
    after: {
      value: 1,
      factKeys: ["b"],
      deriveKeys: [],
    },
  },
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

/** A selector result with the derivation prefix (U+001F) made visible. */
const show = (r: Any) => ({
  value: r.value,
  factKeys: r.factKeys.map((k: string) => k.replace("\u001F", "<1F>")),
  deriveKeys: r.deriveKeys,
});

const counter = (name = "counter") =>
  createModule(name, {
    schema: {
      facts: { n: t.number(), other: t.number(), b: t.number() },
      derivations: { double: t.number() },
    },
    init: (f: Any) => {
      f.n = 2;
      f.other = 7;
      f.b = 1;
    },
    derive: { double: (f: Any) => f.n * 2 },
  } as Any);

/** A second system's module: no fact shares a name with `counter`'s. */
// TODO(directive-2): `...extra` in a module definition cannot be checked; check the sources (F11), resolver batch (F12) and data forms (F13) it holds by hand
const second = (extra: Any = {}) =>
  createModule("bm", {
    schema: {
      facts: { y: t.number(), z: t.number() },
      derivations: { yy: t.number() },
    },
    init: (f: Any) => {
      f.y = 5;
      f.z = 1;
    },
    derive: { yy: (f: Any) => f.y * 2 },
    ...extra,
  } as Any);

const created = (module: Any) => createSystem({ module } as Any) as Any;

const started = (module: Any) => {
  const system = created(module);
  system.start();

  return system;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("L13 gate pins: runTrackedSelector's keys", () => {
  it("a spread copy, Object.create, a Proxy wrapper and Object.assign of a system report the same keys as the system", () => {
    const s = started(counter());
    const select = (st: Any) => st.n + st.double;
    const over = (system: Any) =>
      show(runTrackedSelector(system, new Set(["double"]), select));
    const out = {
      system: over(s),
      spread: over({ ...s }),
      objectCreate: over(Object.create(s)),
      proxy: over(new Proxy(s, {})),
      assign: show(
        runTrackedSelector(
          Object.assign({}, s, { extra: 1 }) as Any,
          new Set(),
          (st: Any) => st.n,
        ),
      ),
    };
    expect(out).toEqual(P.copies);
    s.destroy();
  });

  it("a createTestSystem result reports the facts and derivations a selector reads", () => {
    const ts = createTestSystem({ module: counter() } as never) as Any;
    ts.start();
    const out = {
      proxy: show(
        runTrackedSelector(
          ts,
          new Set(["double"]),
          (st: Any) => st.n + st.double,
        ),
      ),
      closure: show(
        runTrackedSelector(
          ts,
          new Set(),
          () => ts.facts.other + ts.read("double"),
        ),
      ),
    };
    expect(out).toEqual(P.testSystem);
    ts.destroy();
  });

  it("reads of system.derive outside the selector's proxy: a read is a fact key with the prefix, `in` and an unknown name record nothing", () => {
    const s = started(counter());
    const run = (fn: () => unknown) =>
      show(runTrackedSelector(s, new Set(), fn as never));
    const out = {
      derive: show(
        runTrackedSelector(s, new Set(["double"]), () => s.derive.double),
      ),
      read: run(() => s.read("double")),
      in: run(() => ["double" in s.derive, "unk" in s.derive]),
      unknown: run(() => s.derive.unk),
      keys: run(() => Object.keys(s.derive)),
    };
    expect(out).toEqual(P.derive);
    s.destroy();
  });

  it("a selector inside a derivation reports its own keys and does not make the derivation depend on what it read", async () => {
    let sys: Any = null;
    let computes = 0;
    let inner: unknown;
    sys = created(
      createModule("d", {
        schema: {
          facts: { a: t.number(), b: t.number() },
          derivations: { outer: t.number() },
        },
        init: (f: Any) => {
          f.a = 1;
          f.b = 10;
        },
        derive: {
          outer: (f: Any) => {
            computes++;
            const r = runTrackedSelector(sys, new Set(), (st: Any) => st.b);
            inner = show(r);

            return f.a + (r.value as number);
          },
        },
      } as Any),
    );
    sys.start();
    const first = sys.read("outer");
    sys.facts.b = 20;
    await tick();
    const afterB = sys.read("outer");
    sys.facts.a = 2;
    await tick();
    const afterA = sys.read("outer");
    const out = {
      first,
      afterB,
      afterA,
      computes,
      inner,
      selector: show(
        runTrackedSelector(sys, new Set(["outer"]), (st: Any) => st.outer),
      ),
    };
    expect(out).toEqual(P.inDerivation);
    sys.destroy();
  });

  it("a selector on one system that reads another reports the other's fact and derivation among its fact keys", () => {
    const a = started(counter());
    const b = started(second());
    const run = (fn: (st: Any) => unknown) =>
      show(runTrackedSelector(a, new Set(), fn as never));
    const out = {
      both: run((st) => st.other + b.facts.y),
      derivation: run((st) => st.other + b.derive.yy),
      otherOnly: run(() => b.facts.y),
    };
    expect(out).toEqual(P.twoSystems);
    a.destroy();
    b.destroy();
  });
});

describe("L13 gate pins: one tracker, each system's reads kept apart", () => {
  it("a system created, read and destroyed inside a derivation leaves the derivation its own dependencies", async () => {
    let computes = 0;
    const sys = started(
      createModule("a1", {
        schema: {
          facts: { a: t.number(), b: t.number() },
          derivations: { outer: t.number() },
        },
        init: (f: Any) => {
          f.a = 1;
          f.b = 1;
        },
        derive: {
          outer: (f: Any) => {
            computes++;
            const inner = started(second());
            const seen = inner.facts.y + inner.read("yy");
            inner.destroy();

            return f.a + seen;
          },
        },
      } as Any),
    );
    const log: unknown[] = [sys.read("outer"), computes];
    sys.facts.b = 2;
    await tick();
    log.push(sys.read("outer"), computes);
    sys.facts.a = 2;
    await tick();
    log.push(sys.read("outer"), computes);
    const out = {
      log,
      selector: show(
        runTrackedSelector(
          sys,
          new Set(["outer"]),
          (st: Any) => st.outer + st.b,
        ),
      ),
    };
    expect(out).toEqual(P.createdInDerivation);
    sys.destroy();
  });

  it("a system created inside a constraint's `when` leaves the constraint its own dependencies", async () => {
    let evals = 0;
    const seen: unknown[] = [];
    const sys = started(
      createModule("a2", {
        schema: {
          facts: { a: t.number(), b: t.number() },
          requirements: { X: {} },
        },
        init: (f: Any) => {
          f.a = 1;
          f.b = 1;
        },
        constraints: {
          k: {
            when: (f: Any) => {
              evals++;
              const inner = started(second());
              seen.push(inner.facts.y + inner.read("yy"));
              inner.destroy();

              return f.a > 100;
            },
            require: { type: "X" },
          },
        },
        resolvers: { x: { requirement: "X", resolve: async () => {} } },
      } as Any),
    );
    await tick();
    const log = [evals];
    sys.facts.b = 2;
    await tick();
    log.push(evals);
    sys.facts.a = 2;
    await tick();
    log.push(evals);
    const out = { log, seen };
    expect(out).toEqual(P.createdInWhen);
    sys.destroy();
  });

  it("a system created, written and awaited inside a resolver works, and the outer system settles", async () => {
    const seen: unknown[] = [];
    const sys = started(
      createModule("a3", {
        schema: {
          facts: { go: t.boolean(), b: t.number() },
          requirements: { X: {} },
        },
        init: (f: Any) => {
          f.go = false;
          f.b = 0;
        },
        constraints: {
          k: { when: (f: Any) => f.go, require: { type: "X" } },
        },
        resolvers: {
          x: {
            requirement: "X",
            resolve: async (_req: Any, context: Any) => {
              const inner = started(second());
              seen.push(inner.facts.y, inner.read("yy"));
              inner.facts.y = 9;
              await tick();
              seen.push(inner.read("yy"));
              context.facts.b = inner.read("yy");
              inner.destroy();
              context.facts.go = false;
            },
          },
        },
      } as Any),
    );
    sys.facts.go = true;
    await sys.settle();
    const out = { b: sys.facts.b, go: sys.facts.go, seen };
    expect(out).toEqual(P.createdInResolver);
    sys.destroy();
  });

  it("a write to another system inside a derivation runs that system's listeners at once, and the outer fact a listener read becomes a dependency of the derivation; the other system's facts do not", async () => {
    const log: unknown[] = [];
    let computes = 0;
    let sys: Any = null;
    const inner = started(second());
    inner.subscribe(["yy"], () => {
      log.push(["subscribe yy", inner.read("yy"), sys?.facts.c]);
    });
    inner.watch("y", (value: unknown) => {
      log.push(["watch y", value, sys?.facts.c]);
    });
    sys = created(
      createModule("a4", {
        schema: {
          facts: { a: t.number(), c: t.number() },
          derivations: { outer: t.number() },
        },
        init: (f: Any) => {
          f.a = 1;
          f.c = 100;
        },
        derive: {
          outer: (f: Any) => {
            computes++;
            log.push("compute");
            inner.facts.y = computes * 10;
            log.push("wrote");

            return f.a + inner.read("yy");
          },
        },
      } as Any),
    );
    sys.start();
    const values: unknown[] = [sys.read("outer"), computes];
    await tick();
    sys.facts.c = 200;
    await tick();
    values.push(sys.read("outer"), computes);
    inner.facts.z = 2;
    await tick();
    values.push(sys.read("outer"), computes);
    sys.facts.a = 2;
    await tick();
    values.push(sys.read("outer"), computes);
    const out = { values, log };
    expect(out).toEqual(P.nestedFlushInDerivation);
    sys.destroy();
    inner.destroy();
  });

  it("a write to another system inside a constraint's `when` runs that system's listeners at once; the constraint re-evaluates on the outer fact a listener read, and not on the other system's facts", async () => {
    const log: unknown[] = [];
    let evals = 0;
    let sys: Any = null;
    const inner = started(second());
    inner.subscribe(["yy"], () => {
      log.push(["subscribe yy", inner.read("yy"), sys?.facts.c]);
    });
    sys = created(
      createModule("a5", {
        schema: {
          facts: { a: t.number(), c: t.number() },
          requirements: { X: {} },
        },
        init: (f: Any) => {
          f.a = 1;
          f.c = 100;
        },
        constraints: {
          k: {
            when: (f: Any) => {
              evals++;
              inner.facts.y = evals * 10;

              return f.a > 100;
            },
            require: { type: "X" },
          },
        },
        resolvers: { x: { requirement: "X", resolve: async () => {} } },
      } as Any),
    );
    sys.start();
    await tick();
    const counts = [evals];
    sys.facts.c = 200;
    await tick();
    counts.push(evals);
    inner.facts.z = 2;
    await tick();
    counts.push(evals);
    sys.facts.a = 2;
    await tick();
    counts.push(evals);
    const out = { counts, log };
    expect(out).toEqual(P.nestedFlushInWhen);
    sys.destroy();
    inner.destroy();
  });

  // An effect body never runs inside another system's derivation through
  // the public API (a pass starts on a microtask), so the throwing nested
  // call pinned here is a listener, which a write does call at once.
  it("a listener of another system that throws inside a derivation leaves the derivation's own dependencies in place", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let computes = 0;
    let heard = 0;
    const inner = started(second());
    inner.subscribe(["yy"], () => {
      heard++;
      inner.facts.z;
      throw new Error("listener boom");
    });
    const sys = created(
      createModule("a6", {
        schema: {
          facts: { a: t.number(), b: t.number(), c: t.number() },
          derivations: { outer: t.number() },
        },
        init: (f: Any) => {
          f.a = 1;
          f.b = 1;
          f.c = 1;
        },
        derive: {
          outer: (f: Any) => {
            computes++;
            const before = f.a;
            let thrown = "nothing thrown";
            try {
              inner.facts.y = computes * 10;
            } catch (error) {
              thrown = (error as Error).message;
            }

            return [before + f.b, thrown];
          },
        },
      } as Any),
    );
    sys.start();
    const values: unknown[] = [sys.read("outer"), computes];
    await tick();
    sys.facts.c = 2;
    inner.facts.z = 2;
    await tick();
    values.push(sys.read("outer"), computes);
    sys.facts.b = 2;
    await tick();
    values.push(sys.read("outer"), computes);
    sys.facts.a = 2;
    await tick();
    values.push(sys.read("outer"), computes);
    const out = {
      values,
      heard,
      selector: show(runTrackedSelector(sys, new Set(), (st: Any) => st.c)),
    };
    expect(out).toEqual(P.throwingNestedListener);
    sys.destroy();
    inner.destroy();
  });

  it("a subscriber called during a write reads another system without changing what a later selector reports", () => {
    const a = started(counter());
    const b = started(second());
    const heard: unknown[] = [];
    a.subscribe(["double"], () => {
      heard.push([a.read("double"), b.facts.y, b.read("yy")]);
    });
    const during = show(
      runTrackedSelector(b, new Set(["yy"]), (st: Any) => {
        a.facts.n = 5;

        return st.z + st.yy;
      }),
    );
    const out = {
      heard,
      during,
      after: show(runTrackedSelector(a, new Set(), (st: Any) => st.b)),
    };
    expect(out).toEqual(P.synchronousListener);
    a.destroy();
    b.destroy();
  });
});
