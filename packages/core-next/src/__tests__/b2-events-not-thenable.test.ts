/**
 * The events view is not a thenable.
 *
 * 1.35 read any unblocked name on `system.events` as a dispatcher, `then`
 * included, so `await system.events` called that "dispatcher" with the
 * promise's resolve/reject and never settled (and warned
 * `Unknown event type "then"` in development). The intended contract, an
 * owner-approved difference from 1.35: reading `then` on the flat view and
 * on each namespace view is undefined, with no warning, so awaiting the view
 * resolves to the view itself. An event literally named "then" still
 * dispatches through `system.dispatch({ type: "then" })`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

type Any = any;
const load = async (development: boolean) => {
  vi.resetModules();
  vi.doMock("#is-development", () => ({ default: development }));
  const { createModule } = await import("../api/core.js");
  const { t } = await import("../api/schema-builders.js");
  const { createSystem } = await import("../api/system.js");
  const mod = (thenEvent: boolean) =>
    createModule("a", {
      schema: {
        facts: { count: t.number() },
        events: {
          inc: {},
          // biome-ignore lint/suspicious/noThenProperty: the case under test
          ...(thenEvent && { then: {} }),
        },
      },
      init: (f: Any) => {
        f.count = 0;
      },
      events: {
        inc: (f: Any) => {
          f.count += 1;
        },
        ...(thenEvent && {
          // biome-ignore lint/suspicious/noThenProperty: the case under test
          then: (f: Any) => {
            f.count += 10;
          },
        }),
      },
    } as Any);

  return {
    flat: (thenEvent = false) =>
      createSystem({ module: mod(thenEvent) } as Any) as Any,
    namespaced: (thenEvent = false) =>
      createSystem({ modules: { a: mod(thenEvent) } } as Any) as Any,
  };
};

/** Settles within a tick or reports a hang instead of timing out the run. */
const settle = (p: Promise<unknown>) =>
  Promise.race([
    p,
    new Promise((resolve) => setTimeout(() => resolve("HANG"), 50)),
  ]);

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock("#is-development");
});

describe.each([
  ["development", true],
  ["production", false],
] as const)("the events view is not a thenable (%s)", (_, development) => {
  it("flat: then is undefined; await and Promise.resolve give the view", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = (await load(development)).flat();
    system.start();
    const events = system.events;
    expect(events.then).toBeUndefined();
    expect(await settle((async () => await events)())).toBe(events);
    expect(await settle(Promise.resolve(events))).toBe(events);
    // Ordinary events still dispatch.
    events.inc();
    expect(system.facts.count).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("namespaced: each namespace view's then is undefined; awaiting resolves", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = (await load(development)).namespaced();
    system.start();
    expect(system.events.then).toBeUndefined();
    expect(await settle(Promise.resolve(system.events))).toBe(system.events);
    const view = system.events.a;
    expect(view.then).toBeUndefined();
    expect(await settle((async () => await view)())).toBe(view);
    expect(await settle(Promise.resolve(view))).toBe(view);
    view.inc();
    expect(system.facts.a.count).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("flat: an event named then still dispatches through system.dispatch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = (await load(development)).flat(true);
    system.start();
    expect(system.events.then).toBeUndefined();
    system.dispatch({ type: "then" });
    expect(system.facts.count).toBe(10);
    expect(warn).not.toHaveBeenCalled();
  });

  it("namespaced: an event named then still dispatches through system.dispatch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const system = (await load(development)).namespaced(true);
    system.start();
    expect(system.events.a.then).toBeUndefined();
    system.dispatch({ type: "a::then" });
    expect(system.facts.a.count).toBe(10);
    expect(warn).not.toHaveBeenCalled();
  });
});
