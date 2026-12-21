import { createModule, createSystem, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";
import { describe, expect, it, vi } from "vitest";
import {
  sourceFromDOAlarm,
  sourceFromWebSocketMessage,
} from "../cloudflare.js";
import { sourceFromSupabaseChannel } from "../supabase.js";

/**
 * RFC Q11 (A): every `sourceFrom*` helper returns its definition already
 * wrapped in source(), keeping its own members. A definition is wrapped when
 * it carries the feature marker, `Symbol.for("directive.feature")` set to
 * "source". Read it before calling source(): source() marks a plain
 * definition in place and returns the same object, so `source(def) === def`
 * holds for a plain definition too and cannot tell them apart.
 */

const FEATURE = Symbol.for("directive.feature");

function makeFakeStorage() {
  let scheduled: number | null = null;
  return {
    setAlarm: vi.fn(async (at: number) => {
      scheduled = at;
    }),
    deleteAlarm: vi.fn(async () => {
      scheduled = null;
    }),
    getAlarm: vi.fn(async () => scheduled),
  };
}

const fakeSocket = {
  send: vi.fn(),
  close: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};

describe("sourceFrom* results are source-wrapped", () => {
  it("sourceFromDOAlarm", () => {
    const def = sourceFromDOAlarm({
      storage: makeFakeStorage(),
      intervalMs: 1000,
      eventName: "TICK",
    });
    expect(Reflect.get(def, FEATURE)).toBe("source");
    expect(source(def)).toBe(def);
  });

  it("sourceFromWebSocketMessage", () => {
    const def = sourceFromWebSocketMessage({
      socket: fakeSocket as never,
      decode: () => null,
    });
    expect(Reflect.get(def, FEATURE)).toBe("source");
    expect(source(def)).toBe(def);
  });

  it("sourceFromSupabaseChannel", () => {
    const def = sourceFromSupabaseChannel({
      client: {} as never,
      channel: "room",
      events: [],
    });
    expect(Reflect.get(def, FEATURE)).toBe("source");
    expect(source(def)).toBe(def);
  });
});

describe("extra members survive the wrap", () => {
  it("sourceFromDOAlarm keeps tick(), meta and onEvict", () => {
    const def = sourceFromDOAlarm({
      storage: makeFakeStorage(),
      intervalMs: 1000,
      eventName: "TICK",
    });
    expect(typeof def.tick).toBe("function");
    expect(typeof def.attach).toBe("function");
    expect(typeof def.onEvict).toBe("function");
    expect(def.meta).toEqual({
      label: "DO alarm: TICK every 1000ms",
      tags: ["source", "cloudflare", "alarm"],
    });
  });
});

describe("double wrap is harmless", () => {
  it("a caller who wraps again registers, and tick() still publishes", async () => {
    const storage = makeFakeStorage();
    const alarm = sourceFromDOAlarm({
      storage,
      intervalMs: 30_000,
      eventName: "TICK",
      payload: () => ({ at: 1 }),
    });
    const twice = source(source(alarm));
    expect(twice).toBe(alarm);
    expect(twice.tick).toBe(alarm.tick);

    const module = createModule("ticker", {
      schema: {
        facts: { count: t.number() },
        events: { TICK: { at: t.number() } },
      },
      init: (f) => {
        f.count = 0;
      },
      events: {
        TICK: (f) => {
          f.count += 1;
        },
      },
      sources: { alarm: twice },
    });
    const system = createSystem({ module });
    system.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(storage.setAlarm).toHaveBeenCalledTimes(1);
    twice.tick();
    expect(system.facts.count).toBe(1);
    system.stop();
  });
});
