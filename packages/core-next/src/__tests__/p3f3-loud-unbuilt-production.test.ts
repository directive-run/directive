/**
 * P3-F3 in production: silent for options, codes not text for stubs.
 * - `trace: trace()` (an import since B6-4) warns nothing and makes
 *   `system.trace` the trace; without it, `system.trace` throws
 *   featureMissing on use (F4). `history: history()` (an import since
 *   B6-3) makes `system.history` the manager; without it, history and
 *   onHistoryChange throw featureMissing on use (F2).
 * - The unbuilt system members are left out (their names alone would put the
 *   minimal app past its 28,800 B ceiling): a call is the platform's
 *   TypeError, as before this slice.
 * - `featureMissing` (the other L13 entries' stubs; `/testing` is built since
 *   L13a) throws E_FEATURE_MISSING with the code and the export's name as its
 *   message, none of the development text.
 * - `plugins: [undefined]` throws 1.35's production TypeError (reading
 *   'name'), not a mangled one at the first hook.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("#is-development", () => ({ default: false }));

const { createModule } = await import("../api/core.js");
const { FEATURE_MISSING, featureMissing } = await import("../api/missing.js");
const { distributable } = await import("../api/distributable.js");
const { history } = await import("../api/history.js");
const { trace } = await import("../api/trace.js");
const { t } = await import("../api/schema-builders.js");
const { createSystem } = await import("../api/system.js");

afterEach(() => {
  vi.restoreAllMocks();
});

const mod = () =>
  createModule("m", {
    schema: { facts: { n: t.number() }, derivations: {}, events: {} },
    init: (f: any) => {
      f.n = 0;
    },
  } as any);

const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
};

describe.each(["single", "namespaced"])("production, %s system", (form) => {
  const build = (options: Record<string, unknown> = {}): any =>
    form === "single"
      ? createSystem({ module: mod(), ...options } as any)
      : createSystem({ modules: { m: mod() }, ...options } as any);

  it("the trace option warns nothing and turns the trace on; history off throws featureMissing on use (F2)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = build({ history: false, trace: trace() });
    system.start();
    expect(warn).not.toHaveBeenCalled();
    expect(() => system.history).toThrow(
      expect.objectContaining({ code: FEATURE_MISSING, feature: "history" }),
    );
    expect(() => system.onHistoryChange).toThrow(
      expect.objectContaining({ code: FEATURE_MISSING, feature: "history" }),
    );
    expect(system.trace).toEqual([]);
    (form === "single" ? system.facts : system.facts.m).n = 1;
    system.destroy();
  });

  it("with history set, system.history is the manager and nothing warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = build({
      history: history({ maxSnapshots: 10 }),
      trace: trace(),
    });
    system.start();
    expect(warn).not.toHaveBeenCalled();
    expect(system.history).not.toBeNull();
    expect(typeof system.history.goBack).toBe("function");
    expect(system.trace).toEqual([]);
    system.destroy();
  });

  it("no member is left unbuilt: L12a built the distributable snapshot calls (an import since B6-1)", () => {
    const system = build({ distributable: distributable() });
    // L10b built registerModule and unregisterModule.
    expect(typeof system.getDistributableSnapshot()).toBe("object");
    expect(typeof system.watchDistributableSnapshot({}, () => {})).toBe(
      "function",
    );
    system.destroy();
  });
});

describe("production stub exports", () => {
  it("featureMissing throws E_FEATURE_MISSING with the code and the name, no development text", () => {
    // B6: the error for an unconfigured feature slot (F16).
    for (const name of ["inspect", "distributable"]) {
      const error = thrown(() => featureMissing(name, "a helper"));
      expect(error).toMatchObject({ code: FEATURE_MISSING, feature: name });
      expect(error.message).toBe(`[Directive] ${FEATURE_MISSING} ${name}`);
      expect(error.message).not.toContain("@directive-run/core");
    }
  });
});

describe("production plugins: [undefined]", () => {
  it("as in 1.35, a lone one builds, and start() throws the TypeError reading 'name'", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const system = createSystem({ module: mod(), plugins: [undefined] } as any);
    const error = thrown(() => system.start());
    expect(error).toBeInstanceOf(TypeError);
    expect(error.message).toContain("reading 'name'");
    expect(error.code).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(errors.mock.calls.map((call) => call[0])).toContain(
      "[Directive] Plugin emitInit failure",
    );
  });

  it("before another plugin, it throws that TypeError at createSystem, as 1.35 does", () => {
    const error = thrown(() =>
      createSystem({
        module: mod(),
        plugins: [undefined, { name: "real" }],
      } as any),
    );
    expect(error).toBeInstanceOf(TypeError);
    expect(error.message).toContain("reading 'name'");
  });
});
