/**
 * L13 principal review, parity: a non-object entry in `plugins` (the
 * `cond && plugin()` idiom leaves `false` in the array). 1.35 has no shape
 * check (plugins.ts:317–325): the entry is kept, every hook skips it, and its
 * WeakSet add in emitInit rejects, which engine.ts:4902 logs and which ends
 * the init pass. undefined or null throws "reading 'name'" at the next
 * register, or at start() when it is alone. Probes:
 * ~/dev/directive-notes/l13fix/A/plugins-matrix.mjs.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createModule } from "../api/core.js";
import { t } from "../api/schema-builders.js";
import { createSystem } from "../api/system.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const mod = () =>
  createModule("m", {
    schema: {
      facts: { a: t.number() },
      derivations: {},
      events: {},
      requirements: {},
    },
    init: (f: any) => {
      f.a = 0;
    },
  } as any);

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function realPlugin(seen: string[]) {
  return {
    name: "real",
    onInit: () => {
      seen.push("init");
    },
    onStart: () => seen.push("start"),
    onFactSet: (key: string) => seen.push(`set:${key}`),
  };
}

describe("plugins: a non-object entry (1.35)", () => {
  it.each([
    ["false", false],
    ["0", 0],
    ['""', ""],
    ['"str"', "str"],
    ["true", true],
  ])(
    "%s is accepted; init stops at it and the failure is logged",
    async (_label, entry) => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const seen: string[] = [];
      const system = createSystem({
        module: mod(),
        plugins: [entry, realPlugin(seen)],
      } as any);
      await flush();
      system.start();
      system.facts.a = 1;
      expect(system.facts.a).toBe(1);
      // onInit never reached `real`: the entry before it ended the pass.
      expect(seen).toEqual(["start", "set:a"]);
      expect(errors.mock.calls.map((call) => call[0])).toEqual([
        "[Directive] Plugin emitInit failure",
      ]);
      system.destroy();
    },
  );

  it.each([
    ["an array", []],
    ["an uncalled factory", () => ({ name: "x" })],
  ])(
    "%s is a plain entry: no error, every hook runs",
    async (_label, entry) => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const seen: string[] = [];
      const system = createSystem({
        module: mod(),
        plugins: [entry, realPlugin(seen)],
      } as any);
      await flush();
      system.start();
      system.facts.a = 1;
      expect(seen).toEqual(["init", "start", "set:a"]);
      expect(errors).not.toHaveBeenCalled();
      system.destroy();
    },
  );

  it("two falsy entries: the second replaces the first under the name undefined", () => {
    const warns = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    createSystem({ module: mod(), plugins: [false, 0] } as any).destroy();
    expect(warns.mock.calls[0]?.[0]).toBe(
      '[Directive] Plugin "undefined" is already registered, replacing...',
    );
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
  ])(
    "%s throws the TypeError reading 'name': at create beside another plugin, at start alone",
    async (label, entry) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(() =>
        createSystem({
          module: mod(),
          plugins: [entry, { name: "real" }],
        } as any),
      ).toThrow(`Cannot read properties of ${label} (reading 'name')`);
      const lone = createSystem({ module: mod(), plugins: [entry] } as any);
      await flush();
      expect(() => lone.start()).toThrow(
        `Cannot read properties of ${label} (reading 'name')`,
      );
    },
  );
});
