// Ported from packages/core/src/core/__tests__/l12-plugins-non-object-pins-oracle-production.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Production build: the dev flag is the constant `false`.
vi.mock("#is-development", () => ({ default: false }));

const { createModule, createSystem, t } = await import("@directive-run/core");

// L13 principal review, parity: a `plugins` entry that is not a plugin
// object (false, 0, "", "str", an uncalled factory, null, undefined). 1.35
// reads `.name` of every entry: a primitive has none, so it registers under
// the name "undefined" and a second one warns "already registered,
// replacing"; null and undefined throw a TypeError. A non-object entry
// before a real plugin stops the init pass (the real plugin misses onInit
// and 1.35 logs "Plugin emitInit failure"); every later hook still reaches
// it in order. 1.35 warns and logs the same in production. The development half is
// l12-plugins-non-object-pins-oracle.

type Any = any;

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function counter() {
  return createModule("m", {
    schema: {
      facts: { a: t.number() },
      derivations: {},
      events: {},
      requirements: {},
    },
    init: (facts: Any) => {
      facts.a = 0;
    },
  });
}

function real(seen: string[]) {
  return {
    name: "real",
    onInit: () => {
      seen.push("init");
    },
    onStart: () => {
      seen.push("start");
    },
    onFactSet: (key: string) => {
      seen.push(`set:${key}`);
    },
    onStop: () => {
      seen.push("stop");
    },
    onDestroy: () => {
      seen.push("destroy");
    },
  };
}

function factory() {
  return { name: "made" };
}

async function run(plugins: Any[]): Promise<number> {
  const system = createSystem({ module: counter(), plugins } as Any) as Any;
  await wait(2);
  system.start();
  system.facts.a = 1;
  const value = system.facts.a;
  system.stop();
  system.destroy();

  return value;
}

function initFailures(): unknown[] {
  return vi
    .mocked(console.error)
    .mock.calls.map((call) => call[0])
    .filter((message) => String(message).includes("emitInit failure"));
}

function replacing(): unknown[] {
  return vi
    .mocked(console.warn)
    .mock.calls.map((call) => call[0])
    .filter((message) => String(message).includes("already registered"));
}

describe("non-object plugins entries (L13 parity, production)", () => {
  it("after a real plugin: it gets every hook in order", async () => {
    const seen: string[] = [];
    const value = await run([real(seen), false, 0, "", factory, "str"]);

    expect(value).toBe(1);
    expect(seen).toEqual(["init", "start", "set:a", "stop", "destroy"]);
  });

  it("before a real plugin: it misses onInit and gets every later hook in order", async () => {
    const seen: string[] = [];
    const value = await run([false, 0, "", factory, "str", real(seen)]);

    expect(value).toBe(1);
    expect(seen).toEqual(["start", "set:a", "stop", "destroy"]);
    expect(initFailures()).toEqual(["[Directive] Plugin emitInit failure"]);
  });

  it("an uncalled factory before a real plugin does not stop the init pass", async () => {
    const seen: string[] = [];
    await run([factory, real(seen)]);

    expect(seen).toEqual(["init", "start", "set:a", "stop", "destroy"]);
    expect(initFailures()).toEqual([]);
  });

  it("a second nameless entry warns that it replaces the first", async () => {
    await run([false, 0, "", "str", real([])]);

    expect(replacing()).toEqual([
      '[Directive] Plugin "undefined" is already registered, replacing...',
      '[Directive] Plugin "undefined" is already registered, replacing...',
      '[Directive] Plugin "undefined" is already registered, replacing...',
    ]);
  });

  it("a lone falsy entry: the system runs", async () => {
    for (const entry of [false, 0, "", "str", factory]) {
      expect(await run([entry])).toBe(1);
    }
  });

  it("null or undefined next to a real plugin throws a TypeError at createSystem", () => {
    for (const entry of [null, undefined]) {
      expect(() =>
        createSystem({
          module: counter(),
          plugins: [false, 0, "", entry, factory, "str", real([])],
        } as Any),
      ).toThrow(TypeError);
      expect(() =>
        createSystem({
          module: counter(),
          plugins: [real([]), entry],
        } as Any),
      ).toThrow(TypeError);
    }
  });
});
