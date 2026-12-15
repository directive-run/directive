// @ts-nocheck – withQueries config typing, same as the sibling suites
import { createModule, createSystem, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";
import { describe, expect, it } from "vitest";
import {
  createInfiniteQuery,
  createListQuery,
  createQuery,
  createSubscription,
  withQueries,
} from "../index.js";

/**
 * RFC Q11 (A): the package wraps its own source definitions, so a module
 * built from a query registers on 2.0 without the caller importing
 * `@directive-run/core/source`. An entry is wrapped when it carries the
 * feature marker, `Symbol.for("directive.feature")` set to "source". Read it
 * before calling source(): source() marks a plain definition in place and
 * returns the same object, so `source(entry) === entry` holds for a plain
 * entry too and cannot tell them apart.
 */

const FEATURE = Symbol.for("directive.feature");

const key = (f) => (f.id ? { id: f.id as string } : null);

const isWrapped = (sources: Record<string, unknown>) => {
  const entries = Object.values(sources);
  expect(entries.length).toBeGreaterThan(0);
  for (const entry of entries) {
    expect(Reflect.get(entry as object, FEATURE)).toBe("source");
    expect(source(entry as never)).toBe(entry);
  }
};

function moduleOf(fragments: unknown[], extra: Record<string, unknown> = {}) {
  return createModule(
    "m",
    withQueries(fragments, {
      schema: { facts: { id: t.string(), ids: t.array(t.string()) } },
      init: (f) => {
        f.id = "";
        f.ids = [];
      },
      ...extra,
    }),
  );
}

describe("helper results are source-wrapped", () => {
  it("createQuery: focus, reconnect, poll and cache-expiry sources", () => {
    const q = createQuery({
      name: "user",
      key,
      fetcher: async () => 1,
      refetchInterval: 1000,
    });
    // expireAfter defaults to five minutes, so the expiry source is on too.
    expect(Object.keys(q.sources)).toHaveLength(4);
    isWrapped(q.sources);
  });

  it("createListQuery: focus, reconnect and poll sources", () => {
    const q = createListQuery({
      name: "list",
      keys: (f) => (f.ids?.length ? f.ids.map((id) => ({ id })) : null),
      fetcher: async () => 1,
      refetchInterval: 1000,
    });
    expect(Object.keys(q.sources)).toHaveLength(3);
    isWrapped(q.sources);
  });

  it("createInfiniteQuery: the cache-expiry source", () => {
    const q = createInfiniteQuery({
      name: "feed",
      key,
      fetcher: async () => ({ items: [] }),
      getNextPageParam: () => null,
      initialPageParam: 0,
      expireAfter: 1000,
    });
    isWrapped(q.sources);
  });

  it("createSubscription: the stream source", () => {
    const s = createSubscription({
      name: "price",
      key,
      subscribe: () => undefined,
    });
    isWrapped(s.sources);
  });

  it("withQueries: a hand-built fragment's plain source is wrapped", () => {
    const fragment = {
      name: "hand",
      schema: { facts: {}, derivations: {}, events: { PING: {} } },
      sources: { _q_hand_ping: { attach: () => () => {} } },
      events: { PING: () => {} },
    };
    const mod = withQueries([fragment], {
      schema: { facts: {} },
      init: () => {},
    });
    isWrapped(mod.sources);
  });

  it("a module built from the helpers registers and starts on 2.0", async () => {
    const mod = moduleOf([
      createQuery({ name: "user", key, fetcher: async (p) => p.id }),
      createSubscription({ name: "price", key, subscribe: () => undefined }),
    ]);
    const system = createSystem({ module: mod });
    system.start();
    system.facts.id = "a";
    await system.settle();
    expect(system.read("user").data).toBe("a");
    system.destroy();
  });
});

describe("double wrap is harmless", () => {
  it("a caller who wraps a helper's sources again gets the same entries", async () => {
    const q = createQuery({ name: "user", key, fetcher: async (p) => p.id });
    const wrappedAgain = Object.fromEntries(
      Object.entries(q.sources).map(([k, v]) => [k, source(v as never)]),
    );
    for (const k of Object.keys(q.sources)) {
      expect(wrappedAgain[k]).toBe(q.sources[k]);
    }
    const system = createSystem({
      module: moduleOf([{ ...q, sources: wrappedAgain }]),
    });
    system.start();
    system.facts.id = "b";
    await system.settle();
    expect(system.read("user").data).toBe("b");
    system.destroy();
  });

  it("an already wrapped fragment source passes through withQueries as is", () => {
    const ping = source({ attach: () => () => {} });
    const mod = withQueries(
      [
        {
          name: "hand",
          schema: { facts: {}, derivations: {}, events: {} },
          sources: { _q_hand_ping: ping },
        },
      ],
      { schema: { facts: {} }, init: () => {} },
    );
    expect(mod.sources._q_hand_ping).toBe(ping);
  });
});
