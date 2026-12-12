// Ported from packages/core/src/core/__tests__/l10-batch-resolvers-dynamic-oracle.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, createSystem, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";
import { dynamic } from "@directive-run/core/dynamic";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Black-box tests for batched resolvers that are registered, replaced and
// unregistered while a system runs (L10): what unregistering a batched
// resolver does to a batch that is queued or already running, and how long
// unregistering a module waits for a batch it aborted. Public API only; a
// plugin observes the resolver hooks.

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/**
 * A resolver's `batch:` for `config`, made the same way on both engines: read
 * back from a module createModule builds. 1.35 keeps the config as given;
 * 2.0 takes batch() from "@directive-run/core/batch" instead (RFC B5 row F12),
 * which its temporary test bridge (RFC Q7) puts on a module's enabled
 * `batch:`. A resolver registered on its own (system.resolvers.register)
 * passes through no module, so it takes its value from one.
 */
function batchValue(config: { enabled: true; windowMs: number }): unknown {
  // TODO(directive-2): resolver `fetch`'s `batch` is not an object literal; wrap it in batch() from "@directive-run/core/batch" when batching is enabled
  const mod = createModule("batch-value", {
    schema: {
      facts: {},
      derivations: {},
      events: {},
      requirements: { FETCH: { id: t.string() } },
    },
    resolvers: {
      fetch: { requirement: "FETCH", batch: config, resolveBatch() {} },
    },
  } as never) as unknown as { resolvers: { fetch: { batch: unknown } } };

  return mod.resolvers.fetch.batch;
}
const sorted = (xs: string[]) => [...xs].sort();

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { promise, open };
}

interface Log {
  completes: string[];
  cancels: string[];
}

function recorder() {
  const log: Log = { completes: [], cancels: [] };
  const plugin = {
    name: "rec",
    onResolverComplete: (_resolver: string, req: { id: string }) => {
      log.completes.push(req.id);
    },
    onResolverCancel: (_resolver: string, req: { id: string }) => {
      log.cancels.push(req.id);
    },
  };

  return { log, plugin };
}

/** A module whose `want` fact lists the ids to fetch, with no FETCH resolver. */
function fetcher() {
  return createModule("m", {
    schema: {
      facts: { want: t.array<string>() },
      derivations: {},
      events: {},
      requirements: { FETCH: { id: t.string() } },
    },
    init: (f: any) => {
      f.want = [];
    },
    constraints: {
      fetch: {
        when: (f: any) => f.want.length > 0,
        require: (f: any) =>
          f.want.map((id: string) => ({ type: "FETCH", id })),
      },
    },
  } as never);
}

function batchHandler(
  impl?: (ids: string[], ctx: any) => Promise<unknown> | unknown,
) {
  const calls: string[][] = [];
  const contexts: any[] = [];
  const fn = async (reqs: Array<{ id: string }>, ctx: any) => {
    calls.push(reqs.map((r) => r.id));
    contexts.push(ctx);

    return impl?.(
      reqs.map((r) => r.id),
      ctx,
    );
  };

  return { calls, contexts, fn };
}

describe("unregistering a batched resolver", () => {
  function build(resolveBatch: unknown) {
    const { log, plugin } = recorder();
    const system = createSystem({
      module: fetcher(),
      plugins: [plugin],
      dynamic: dynamic(),
    } as never) as any;
    system.start();
    // TODO(directive-2): resolver `batch` is not an object literal; wrap it in batch() from "@directive-run/core/batch" when batching is enabled
    system.resolvers.register("fetch", {
      requirement: "FETCH",
      key: (req: { id: string }) => req.id,
      batch: batchValue({ enabled: true, windowMs: 100 }),
      resolveBatch,
    });

    return { system, log };
  }

  it("cancels the requirements still queued, and the handler never runs", async () => {
    const h = batchHandler();
    const { system, log } = build(h.fn);
    system.facts.want = ["a", "b"];
    await advance(10);
    expect(h.calls).toEqual([]);

    // TODO(directive-2): resolvers.unregister needs dynamic() on the system it runs on; add `dynamic: dynamic()` from "@directive-run/core/dynamic" to that createSystem
    system.resolvers.unregister("fetch");
    expect(sorted(log.cancels)).toEqual(["a", "b"]);

    await advance(1000);
    expect(h.calls).toEqual([]);
    expect(log.completes).toEqual([]);
    system.destroy();
  });

  it("is a clean slate for a resolver registered under the same id afterwards", async () => {
    const first = batchHandler();
    const { system, log } = build(first.fn);
    system.facts.want = ["a", "b"];
    await advance(10);
    // TODO(directive-2): resolvers.unregister needs dynamic() on the system it runs on; add `dynamic: dynamic()` from "@directive-run/core/dynamic" to that createSystem
    system.resolvers.unregister("fetch");

    const second = batchHandler();
    // TODO(directive-2): resolver `batch` is not an object literal; wrap it in batch() from "@directive-run/core/batch" when batching is enabled
    // TODO(directive-2): resolvers.register needs dynamic() on the system it runs on; add `dynamic: dynamic()` from "@directive-run/core/dynamic" to that createSystem
    system.resolvers.register("fetch", {
      requirement: "FETCH",
      key: (req: { id: string }) => req.id,
      batch: batchValue({ enabled: true, windowMs: 100 }),
      resolveBatch: second.fn,
    });
    system.facts.want = [];
    await advance(10);
    system.facts.want = ["c"];
    await advance(1000);

    // Nothing queued under the old resolver reaches the new one.
    expect(first.calls).toEqual([]);
    expect(second.calls).toEqual([["c"]]);
    expect(log.completes).toEqual(["c"]);
    system.destroy();
  });

  it("aborts a batch that is running, and what it returns afterwards completes nothing", async () => {
    const g = gate();
    const h = batchHandler(async () => {
      await g.promise;
    });
    const { system, log } = build(h.fn);
    system.facts.want = ["a", "b"];
    await advance(150);
    expect(h.calls).toEqual([["a", "b"]]);
    expect(h.contexts[0].signal.aborted).toBe(false);

    // TODO(directive-2): resolvers.unregister needs dynamic() on the system it runs on; add `dynamic: dynamic()` from "@directive-run/core/dynamic" to that createSystem
    system.resolvers.unregister("fetch");
    expect(h.contexts[0].signal.aborted).toBe(true);

    g.open();
    await advance(100);
    expect(log.completes).toEqual([]);
    system.destroy();
  });

  it("leaves another batched resolver's queue and running batch alone", async () => {
    const { log, plugin } = recorder();
    const mod = createModule("two", {
      schema: {
        facts: { go: t.boolean() },
        derivations: {},
        events: {},
        requirements: { ONE: {}, TWO: {} },
      },
      init: (f: any) => {
        f.go = false;
      },
      constraints: {
        one: { when: (f: any) => f.go, require: { type: "ONE" } },
        two: { when: (f: any) => f.go, require: { type: "TWO" } },
      },
    } as never);
    const system = createSystem({
      module: mod,
      plugins: [plugin],
      dynamic: dynamic(),
    } as never) as any;
    system.start();
    const kept = batchHandler();
    // TODO(directive-2): resolver `batch` is not an object literal; wrap it in batch() from "@directive-run/core/batch" when batching is enabled
    system.resolvers.register("one", {
      requirement: "ONE",
      batch: batchValue({ enabled: true, windowMs: 100 }),
      resolveBatch: kept.fn,
    });
    // TODO(directive-2): resolver `batch` is not an object literal; wrap it in batch() from "@directive-run/core/batch" when batching is enabled
    system.resolvers.register("two", {
      requirement: "TWO",
      batch: batchValue({ enabled: true, windowMs: 100 }),
      resolveBatch: async () => {},
    });
    system.facts.go = true;
    await advance(10);
    system.resolvers.unregister("two");
    await advance(1000);

    expect(kept.calls).toHaveLength(1);
    expect(log.completes).toHaveLength(1);
    expect(log.cancels).toHaveLength(1);
    system.destroy();
  });
});

describe("unregistering a module that owns a batched resolver", () => {
  function build(resolveBatch: unknown) {
    const keep = createModule("keep", {
      schema: { facts: { k: t.number() } },
      init: () => {},
    });
    const gone = createModule("gone", {
      schema: {
        facts: { go: t.boolean() },
        derivations: {},
        events: {},
        requirements: { LOAD: {} },
      },
      init: (f: any) => {
        f.go = false;
      },
      constraints: {
        load: { when: (f: any) => f.go, require: { type: "LOAD" } },
      },
      resolvers: {
        load: {
          requirement: "LOAD",
          batch: batch({ enabled: true, windowMs: 10 }),
          resolveBatch,
        },
      },
    } as never);
    // TODO(directive-2): added dynamic() because resolvers.unregister is used in tests/core/l10-batch-resolvers-dynamic-oracle.test.ts (and 3 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: keep,
      dynamic: dynamic(),
    } as never) as any;
    system.start();
    system.registerModule(gone as never);

    return system;
  }

  it("waits for the batch it aborted to finish before it resolves", async () => {
    const g = gate();
    const h = batchHandler(async () => {
      await g.promise;
    });
    const system = build(h.fn);
    system.facts.go = true;
    await advance(50);
    expect(h.calls).toHaveLength(1);

    let done = false;
    const unregistered = system.unregisterModule("gone").then(() => {
      done = true;
    });
    expect(h.contexts[0].signal.aborted).toBe(true);
    await advance(1000);
    expect(done).toBe(false);

    g.open();
    await advance(10);
    await unregistered;
    expect(done).toBe(true);
    await system.stop();
  });

  it("gives up waiting on a batch that ignores its signal and never settles", async () => {
    const h = batchHandler(() => new Promise(() => {}));
    const system = build(h.fn);
    system.facts.go = true;
    await advance(50);
    expect(h.calls).toHaveLength(1);

    let done = false;
    const unregistered = system.unregisterModule("gone").then(() => {
      done = true;
    });
    await advance(1000);
    expect(done).toBe(false);

    await advance(120_000);
    await unregistered;
    expect(done).toBe(true);
    await system.stop();
  });
});

describe("assigning abortOn to a constraint whose requirement is queued in a batch", () => {
  // The add was dispatched while the constraint had no abortOn, so it was
  // bound to nothing; the batch reads the binding when it flushes.
  it("binds the batch to the live facts: its write to the key lands", async () => {
    const seen: string[] = [];
    const fetch = {
      when: (f: any) => f.want.length > 0,
      require: (f: any) => f.want.map((id: string) => ({ type: "FETCH", id })),
    };
    const mod = createModule("m", {
      schema: {
        facts: { want: t.array<string>(), status: t.string() },
        derivations: {},
        events: {},
        requirements: { FETCH: { id: t.string() } },
      },
      init: (f: any) => {
        f.want = [];
        f.status = "idle";
      },
      constraints: { fetch },
      resolvers: {
        fetch: {
          requirement: "FETCH",
          key: (req: { id: string }) => req.id,
          batch: batch({ enabled: true, windowMs: 50 }),
          resolveBatch: async (_reqs: unknown, context: any) => {
            context.facts.status = "from-batch";
            seen.push(`aborted ${context.signal.aborted}`);
          },
        },
      },
    } as never);
    const system = createSystem({
      module: mod,
      dynamic: dynamic(),
    } as never) as any;
    system.start();
    system.facts.want = ["a"];
    await advance(10);
    system.constraints.assign("fetch", { ...fetch, abortOn: ["status"] });
    await advance(100);

    expect(seen).toEqual(["aborted false"]);
    expect(system.facts.status).toBe("from-batch");
    system.destroy();
  });
});
