/**
 * B6-6 of the feature-imports RFC: a module's sources as an import (F11).
 * `sources: { feed: source(def) }` from "@directive-run/core/source"
 * attaches, gates and publishes as 1.35's plain definition; an entry that is
 * not wrapped throws featureMissing("source") at createSystem and at
 * registerModule, naming the module and the key; no `sources:` key, or an
 * empty one, never throws. The part's semantics (gates, linger, coalesce,
 * onEvict, module-scoped publish, start/stop) are the l5* tests', which pass
 * their definitions through source().
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FEATURE } from "../api/feature.js";
import { FEATURE_MISSING } from "../api/missing.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { inspect } from "../inspect.js";
import { source } from "../source.js";
import type { SourcesOption } from "../source.js";
import { createTestSystem } from "../utils/testing.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const text = (by: string) =>
  `[Directive] source is not configured: wrap each \`sources:\` entry in source() from "@directive-run/core/source" (${by} needs it).`;

/** A source that records its attaches and detaches, publishing `poke`. */
const recorded = (log: string[], name = "feed") => ({
  attach: (publish: (type: string) => void) => {
    log.push(`attach ${name}`);
    publish("poke");

    return () => {
      log.push(`detach ${name}`);
    };
  },
});

function mod(id: string, sources?: Record<string, unknown>) {
  return createModule(id, {
    schema: {
      facts: { hits: t.number() },
      derivations: {},
      events: { poke: {} },
    },
    init: (f: any) => {
      f.hits = 0;
    },
    events: {
      poke: (f: any) => {
        f.hits += 1;
      },
    },
    ...(sources && { sources }),
  } as never);
}

const missing = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
};

describe("source() (a): attaches and publishes as 1.35's plain definition", () => {
  it("attaches at start, publishes the module's event, detaches at stop", () => {
    const log: string[] = [];
    const system: any = createSystem({
      module: mod("m", { feed: source(recorded(log)) }),
      inspect: inspect(),
    } as never);
    system.start();
    expect(log).toEqual(["attach feed"]);
    expect(system.facts.hits).toBe(1);
    expect(system.inspect().sources).toMatchObject([
      { id: "feed", moduleId: "m", attached: true, publishCount: 1 },
    ]);
    system.stop();
    expect(log).toEqual(["attach feed", "detach feed"]);
    system.destroy();
  });

  it("namespaced: each module's wrapped source attaches under its namespace", () => {
    const log: string[] = [];
    const system: any = createSystem({
      modules: {
        a: mod("a", { feed: source(recorded(log, "a")) }),
        b: mod("b"),
      },
    } as never);
    system.start();
    expect(log).toEqual(["attach a"]);
    expect(system.facts.a.hits).toBe(1);
    system.destroy();
  });
});

describe("an unwrapped definition (b) throws featureMissing at registration", () => {
  it("createSystem, single module: the code, the slot, the module, the key and the import", () => {
    const error = missing(() =>
      createSystem({
        module: mod("m", { ok: source(recorded([])), feed: recorded([]) }),
      } as never),
    );
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.feature).toBe("source");
    expect(error.by).toBe('module "m" source "feed"');
    expect(error.message).toBe(text('module "m" source "feed"'));
  });

  it("createSystem, namespaced: names the namespace and the local key", () => {
    const error = missing(() =>
      createSystem({
        modules: { a: mod("a"), b: mod("b", { feed: recorded([]) }) },
      } as never),
    );
    expect(error.code).toBe(FEATURE_MISSING);
    expect(error.message).toBe(text('module "b" source "feed"'));
  });

  it("an object that only looks wrapped (no FEATURE key) throws", () => {
    const fake = { ...recorded([]), install: () => {} };
    expect(
      missing(() => createSystem({ module: mod("m", { fake }) } as never))
        .feature,
    ).toBe("source");
  });

  it("registerModule: throws before anything registers; wrapped attaches at once on a running system", () => {
    const system: any = createSystem({ module: mod("m") } as never);
    system.start();
    const late = (sources: Record<string, unknown>) =>
      createModule("late", {
        schema: { facts: { more: t.number() }, derivations: {}, events: {} },
        init: (f: any) => {
          f.more = 0;
        },
        sources,
      } as never);
    const error = missing(() =>
      system.registerModule(late({ feed: recorded([]) })),
    );
    expect(error.message).toBe(text('module "late" source "feed"'));
    expect("more" in system.facts).toBe(false);
    // The system was built with no sources: the first wrapped one brings the
    // part, attached at once as 1.35's registerModule does after start.
    const log: string[] = [];
    system.registerModule(late({ feed: source(recorded(log)) }));
    expect(log).toEqual(["attach feed"]);
    system.stop();
    expect(log).toEqual(["attach feed", "detach feed"]);
    system.destroy();
  });

  it("namespaced registerModule: the same error, naming the namespace", () => {
    const system: any = createSystem({ modules: { a: mod("a") } } as never);
    const error = missing(() =>
      system.registerModule("b", mod("b", { feed: recorded([]) })),
    );
    expect(error.message).toBe(text('module "b" source "feed"'));
    const log: string[] = [];
    system.registerModule("c", mod("c", { feed: source(recorded(log, "c")) }));
    system.start();
    expect(log).toEqual(["attach c"]);
    expect(system.facts.c.hits).toBe(1);
    system.destroy();
  });

  it("registerModule inside onStart: the part it brings attaches once", () => {
    const log: string[] = [];
    const host = createModule("m", {
      schema: { facts: { n: t.number() }, derivations: {}, events: {} },
      init: (f: any) => {
        f.n = 0;
      },
      hooks: {
        onStart: () => {
          system.registerModule(mod("late", { feed: source(recorded(log)) }));
        },
      },
    } as never);
    // onStart runs at start(), after this binding is set.
    const system: any = createSystem({ module: host } as never);
    system.start();
    expect(log).toEqual(["attach feed"]);
    system.stop();
    expect(log).toEqual(["attach feed", "detach feed"]);
    system.destroy();
  });

  it("registerModule inside onStart, no static sources: attaches after every onStart hook, before the plugins' onStart and before start() returns (1.35)", () => {
    const log: string[] = [];
    const def = (name: string, more?: object) => ({
      attach: () => {
        log.push(`${name}.attach`);

        return () => undefined;
      },
      ...more,
    });
    const hooked = (id: string, onStart: () => void) =>
      createModule(id, {
        schema: { facts: { n: t.number() }, derivations: {}, events: {} },
        init: (f: any) => {
          f.n = 0;
        },
        hooks: { onStart },
      } as never);
    const system: any = createSystem({
      modules: {
        a: hooked("a", () => {
          log.push("a.onStart");
          system.registerModule(
            "c",
            mod("c", {
              late: source(def("late", { active: () => true })),
              late2: source(def("late2")),
            }),
          );
          log.push("a.onStart.end");
        }),
        b: hooked("b", () => log.push("b.onStart")),
      },
      plugins: [{ name: "rec", onStart: () => log.push("onStart") }],
    } as never);
    system.start();
    log.push("start-returned");
    expect(log).toEqual([
      "a.onStart",
      "a.onStart.end",
      "b.onStart",
      "late2.attach",
      "late.attach",
      "onStart",
      "start-returned",
    ]);
    system.destroy();
  });
});

describe("no sources need no feature (c)", () => {
  it("no `sources:` key and an empty map never throw", () => {
    for (const module of [mod("m"), mod("m", {})]) {
      const system: any = createSystem({ module, inspect: inspect() } as never);
      system.start();
      expect(system.inspect().sources).toEqual([]);
      expect(system.inspect().attachedSourceCount).toBe(0);
      system.destroy();
    }
  });

  it("evict() is on a system with no sources: it ends the system as 1.35's", async () => {
    const system: any = createSystem({ module: mod("m") } as never);
    system.start();
    await system.evict();
    expect(system.isRunning).toBe(false);
    system.start();
    expect(system.isRunning).toBe(false);
  });
});

describe("source() is idempotent and keeps the definition's members (d)", () => {
  it("source(source(d)) is source(d); d is tagged in place, its own keys unchanged", () => {
    const def = recorded([]);
    const once = source(def);
    expect(once).toBe(def);
    expect(source(once)).toBe(once);
    expect((once as any)[FEATURE]).toBe("source");
    expect(Object.keys(def)).toEqual(["attach"]);
    // A frozen definition cannot take the tag: it is the result's prototype.
    const frozen = Object.freeze(recorded([]));
    const wrapped = source(frozen);
    expect(Object.getPrototypeOf(wrapped)).toBe(frozen);
    expect(source(wrapped)).toBe(wrapped);
    const system: any = createSystem({
      module: mod("m", { feed: wrapped }),
    } as never);
    system.start();
    expect(system.facts.hits).toBe(1);
    system.destroy();
  });

  it("a class instance and a definition that keeps state on `this` work as in 1.35", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    class Feed {
      publish?: (e: string) => void;
      attach(p: (e: string) => void) {
        this.publish = p;

        return () => undefined;
      }
      tick() {
        this.publish?.("poke");
      }
    }
    const feed = new Feed();
    let system: any = createSystem({
      module: mod("m", { feed: source(feed) }),
    } as never);
    system.start();
    feed.tick();
    expect(errors).not.toHaveBeenCalled();
    expect(system.facts.hits).toBe(1);
    system.destroy();
    const obj = {
      publish: undefined as ((e: string) => void) | undefined,
      attach(p: (e: string) => void) {
        this.publish = p;

        return () => undefined;
      },
      tick() {
        this.publish?.("poke");
      },
    };
    const wrapped = source(obj);
    system = createSystem({ module: mod("m", { feed: wrapped }) } as never);
    system.start();
    obj.tick();
    expect(system.facts.hits).toBe(1);
    wrapped.tick();
    expect(system.facts.hits).toBe(2);
    system.destroy();
  });

  it("a tick() member (sourceFromDOAlarm's shape) stays and shares the attach's closure", () => {
    let publish: ((e: string) => void) | undefined;
    const alarm = {
      attach: (p: (e: string) => void) => {
        publish = p;

        return () => {
          publish = undefined;
        };
      },
      tick: () => publish?.("poke"),
      meta: { label: "alarm" },
    };
    const wrapped = source(alarm);
    expect(wrapped.tick).toBe(alarm.tick);
    const system: any = createSystem({
      module: mod("m", { alarm: wrapped }),
      inspect: inspect(),
    } as never);
    system.start();
    alarm.tick();
    wrapped.tick();
    expect(system.facts.hits).toBe(2);
    expect(system.inspect().sources[0].meta).toEqual({ label: "alarm" });
    system.destroy();
  });
});

describe("internal consumers pass source() through (h)", () => {
  it("createTestSystem: a wrapped source attaches; an unwrapped one throws", () => {
    const log: string[] = [];
    const system: any = createTestSystem({
      module: mod("m", { feed: source(recorded(log)) }),
    } as never);
    system.start();
    expect(log).toEqual(["attach feed"]);
    system.destroy();
    expect(
      missing(() =>
        createTestSystem({ module: mod("m", { feed: recorded([]) }) } as never),
      ).code,
    ).toBe(FEATURE_MISSING);
  });
});

describe("the module types require source() for each entry (e)", () => {
  // `pnpm typecheck` checks each @ts-expect-error below.
  const attach = () => () => undefined;

  it("createModule: a wrapped entry with a gate type-checks as 1.35's plain one did", () => {
    const typed = createModule("typed", {
      schema: {
        facts: { room: t.string() },
        derivations: {},
        events: {},
        requirements: {},
      },
      init: (f) => {
        f.room = "a";
      },
      sources: {
        feed: source({ key: (f) => f.room, attach }),
        tick: source({ attach, tick: () => undefined }),
      },
    });
    expect(Object.keys(typed.sources ?? {})).toEqual(["feed", "tick"]);
    expect(typeof source({ attach, tick: () => 1 }).tick).toBe("function");
  });

  it("a known context types the gate's facts: SourcesOption<F> and source<F>()", () => {
    type Facts = { room: string };
    const known: SourcesOption<Facts> = {
      feed: source({ key: (f) => f.room, attach }),
      // @ts-expect-error the gate reads Facts: no `nope`
      typo: source({ key: (f) => f.nope, attach }),
    };
    // @ts-expect-error the gate reads Facts: no `nope`
    source<Facts>({ key: (f) => f.nope, attach });
    expect(Object.keys(known)).toEqual(["feed", "typo"]);
  });

  it("createModule: 1.35's plain definition is a type error naming the import, and throws", () => {
    const plain = createModule("plain", {
      schema: {
        facts: { room: t.string() },
        derivations: {},
        events: {},
        requirements: {},
      },
      init: (f) => {
        f.room = "a";
      },
      sources: {
        // @ts-expect-error 1.35's `{ attach }`: wrap it in source()
        feed: { attach },
      },
    });
    expect(missing(() => createSystem({ module: plain })).feature).toBe(
      "source",
    );
  });
});
