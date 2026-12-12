// Ported from packages/core/src/plugins/__tests__/audit-ledger.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, createSystem, t } from "@directive-run/core";
import {
  type AuditEntry,
  createAuditLedger,
  memorySink,
} from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";
import { history } from "@directive-run/core/history";
import { inspect } from "@directive-run/core/inspect";
import { meta } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";
import { predicates } from "@directive-run/core/predicates";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// happy-dom or node fine; we use node.
const flushTick = () => new Promise<void>((r) => setTimeout(r, 0));

// ============================================================================
// Test module
// ============================================================================

function makeModule() {
  // TODO(directive-2): constraint data `when` needs predicates() on the system it runs on; add `predicates: predicates()` from "@directive-run/core/predicates" to that createSystem
  return createModule("checkout", {
    schema: {
      facts: {
        cartTotal: t.number(),
        region: t.string(),
        active: t.boolean(),
      },
      derivations: {},
      events: {},
      requirements: { CHECKOUT: {} },
    },
    init: (facts) => {
      facts.cartTotal = 0;
      facts.region = "US";
      facts.active = false;
    },
    constraints: {
      canCheckout: {
        when: { cartTotal: { $gte: 50 }, region: { $in: ["US", "EU"] } },
        require: { type: "CHECKOUT" },
      },
    },
  });
}

// ============================================================================
// Capture
// ============================================================================

describe("createAuditLedger — captures observation events", () => {
  let ledger: ReturnType<typeof createAuditLedger>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let system: any;

  beforeEach(() => {
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    // TODO(directive-2): added inspect() because createAuditLedger() is used in tests/plugins/audit-ledger.test.ts (and 2 more) and could not be traced to one system; remove if this system never uses it
    // TODO(directive-2): added observe() because createAuditLedger() is used in tests/plugins/audit-ledger.test.ts (and 2 more) and could not be traced to one system; remove if this system never uses it
    // TODO(directive-2): added meta() because createAuditLedger() is used in tests/plugins/audit-ledger.test.ts (and 2 more) and could not be traced to one system; remove if this system never uses it
    system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
  });

  afterEach(() => {
    system.destroy();
    ledger.destroy();
  });

  it("captures system.init / system.start", () => {
    system.start();
    const entries = ledger.query();
    expect(entries.some((e) => e.kind === "system.init")).toBe(true);
    expect(entries.some((e) => e.kind === "system.start")).toBe(true);
  });

  it("captures constraint.evaluate with whenSpec + whenExplain", async () => {
    system.start();
    await flushTick();

    const evals = ledger.query({ kind: "constraint.evaluate" });
    expect(evals.length).toBeGreaterThan(0);
    const e = evals[0] as Extract<AuditEntry, { kind: "constraint.evaluate" }>;
    expect(e.constraintId).toBe("canCheckout");
    expect(e.whenSpec).toBeDefined();
    expect(e.whenExplain).toBeDefined();
    expect(e.whenExplain!.length).toBeGreaterThan(0);
  });

  it("captures fact.change with prior + next", async () => {
    system.start();
    await flushTick();
    system.facts.cartTotal = 75;
    await flushTick();

    const changes = ledger.query({
      kind: "fact.change",
      factPath: "cartTotal",
    });
    expect(changes.length).toBeGreaterThan(0);
    const c = changes[0] as Extract<AuditEntry, { kind: "fact.change" }>;
    expect(c.key).toBe("cartTotal");
    expect(c.next).toBe(75);
  });
});

// ============================================================================
// Query API + shortcuts
// ============================================================================

describe("createAuditLedger — query API", () => {
  it("filters by kind", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();

    const evals = ledger.query({ kind: "constraint.evaluate" });
    for (const e of evals) {
      expect(e.kind).toBe("constraint.evaluate");
    }

    system.destroy();
  });

  it("recent(n) returns the last N entries", () => {
    const sink = memorySink();
    for (let i = 0; i < 20; i++) {
      sink.write({
        seq: i,
        ts: i,
        kind: "fact.change",
        key: "x",
        prior: i - 1,
        next: i,
        prevHash: null,
      } as AuditEntry);
    }
    const last5 = sink.recent(5);
    expect(last5).toHaveLength(5);
    expect(
      (last5[0] as Extract<AuditEntry, { kind: "fact.change" }>).next,
    ).toBe(15);
  });

  it("forFact / forConstraint shortcuts work", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    system.facts.cartTotal = 100;
    await flushTick();

    const cartFacts = ledger.forFact("cartTotal");
    expect(cartFacts.length).toBeGreaterThan(0);

    const canCheckoutEvals = ledger.forConstraint("canCheckout");
    expect(canCheckoutEvals.length).toBeGreaterThan(0);

    system.destroy();
  });

  it("changedBetween filter parses ISO strings strictly", () => {
    const sink = memorySink();
    for (let i = 0; i < 5; i++) {
      sink.write({
        seq: i,
        ts: 1700000000000 + i * 1000,
        kind: "fact.change",
        key: "x",
        prior: null,
        next: i,
        prevHash: null,
      } as AuditEntry);
    }
    const inRange = sink.query({
      changedBetween: [1700000000500, 1700000002500],
    });
    expect(inRange.length).toBeGreaterThan(0);

    expect(() => sink.query({ changedBetween: ["not a date", 0] })).toThrow(
      /parseable ISO/,
    );
  });

  it("query factPath is exact-match only — no LIKE wildcards", () => {
    const sink = memorySink();
    sink.write({
      seq: 0,
      ts: 0,
      kind: "fact.change",
      key: "user.email",
      prior: null,
      next: "a@b.com",
      prevHash: null,
    } as AuditEntry);

    // Wildcard "%" should NOT match anything.
    const wildcard = sink.query({ factPath: "%" });
    expect(wildcard).toHaveLength(0);

    const exact = sink.query({ factPath: "user.email" });
    expect(exact).toHaveLength(1);
  });
});

// ============================================================================
// Capacity-bound ring buffer (memory sink; SQLite is a separate sink)
// ============================================================================

describe("memorySink — bounded capacity", () => {
  it("drops oldest entries past capacity", () => {
    const sink = memorySink({ capacity: 3 });
    for (let i = 0; i < 10; i++) {
      sink.write({
        seq: i,
        ts: i,
        kind: "fact.change",
        key: "x",
        prior: i - 1,
        next: i,
        prevHash: null,
      } as AuditEntry);
    }
    const all = sink.toJSON().entries;
    expect(all).toHaveLength(3);
    expect((all[0] as Extract<AuditEntry, { kind: "fact.change" }>).next).toBe(
      7,
    );
    expect((all[2] as Extract<AuditEntry, { kind: "fact.change" }>).next).toBe(
      9,
    );
  });
});

// ============================================================================
// Hash chain — verify() detects tampering
// ============================================================================

describe("createAuditLedger — hash chain integrity", () => {
  it("verify() returns valid: true on a clean chain (sync)", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    system.facts.cartTotal = 75;
    await flushTick();

    const result = ledger.verify() as Extract<
      ReturnType<typeof ledger.verify>,
      { valid: boolean }
    >;
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.entryCount).toBeGreaterThan(0);
    }

    system.destroy();
  });

  it("verify() catches a tampered entry via a sink-level swap (stableStringify canonicalization)", async () => {
    // Entries are now frozen at write time, so in-process mutation
    // throws — see the "freezes entries at write time" test below.
    // To exercise the verify() tamper path, we install a sink wrapper
    // that swaps a payload at query time (modeling persisted-bytes
    // tampering on the way back from disk).
    const realSink = memorySink();
    let swap: ((entries: AuditEntry[]) => void) | null = null;
    const sink: typeof realSink = {
      ...realSink,
      query: realSink.query.bind(realSink),
      recent: realSink.recent.bind(realSink),
      forFact: realSink.forFact.bind(realSink),
      forConstraint: realSink.forConstraint.bind(realSink),
      write: realSink.write.bind(realSink),
      clear: realSink.clear.bind(realSink),
      destroy: realSink.destroy.bind(realSink),
      toJSON: () => {
        const out = realSink.toJSON();
        if (swap) {
          const cloned = JSON.parse(JSON.stringify(out)) as typeof out;
          swap(cloned.entries as AuditEntry[]);
          return cloned;
        }
        return out;
      },
    };
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger({ sink });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    system.facts.cartTotal = 50;
    await flushTick();

    const before = ledger.verify();
    expect(before.valid).toBe(true);

    // Now tell the sink wrapper to mutate entry[1].kind on the next
    // toJSON() call. verify() pulls entries via toJSON, so this models
    // persisted-bytes tampering visible to the verifier.
    // Derive the tampered value from the one that is there, so the swap is
    // always a real edit. This wrote a literal `"fact.change"` and went inert
    // the day entry[1] became a `fact.change` of its own accord — the test
    // then passed by tampering with nothing, which is the failure mode a
    // tamper-detection test can least afford.
    swap = (entries) => {
      const target = entries[1] as { kind: string } | undefined;
      if (!target) throw new Error("fixture: no entry at index 1 to tamper");
      const before = target.kind;
      target.kind =
        before === "fact.change" ? "constraint.evaluate" : "fact.change";
      expect(target.kind).not.toBe(before);
    };

    const after = ledger.verify();
    expect(after.valid).toBe(false);
    if (!after.valid) {
      expect(after.brokenAt).toBeGreaterThanOrEqual(0);
      expect(after.expectedHash).toBeDefined();
      expect(after.actualHash).toBeDefined();
    }

    system.destroy();
  });

  it("verify({ strong: true }) THROWS — reserved for v2, no silent no-op", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();

    expect(() => ledger.verify({ strong: true })).toThrow(
      /strong: true.*reserved for v2/,
    );

    system.destroy();
  });

  it("genesis entry has prevHash: null", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();

    const entries = ledger.toJSON().entries;
    expect(entries[0]?.prevHash).toBeNull();
    expect(entries[1]?.prevHash).not.toBeNull();

    system.destroy();
  });
});

// ============================================================================
// Plugin lifecycle
// ============================================================================

describe("createAuditLedger — plugin lifecycle", () => {
  it("destroy() unsubscribes from observation events", async () => {
    // Use a separate sink we own so we can inspect it after destroy.
    const sink = memorySink();
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger({ sink });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    const before = sink.toJSON().entries.length;
    expect(before).toBeGreaterThan(0);

    // Destroy the SUBSCRIPTION but keep the sink alive (using detach
    // pattern). For the public API, destroy() empties + detaches. To
    // test the unsubscribe, we just check fact mutations after destroy
    // don't grow the (now-detached) sink.
    ledger.destroy();
    const afterDestroy = sink.toJSON().entries.length;
    // destroy() empties the sink as part of cleanup.
    expect(afterDestroy).toBe(0);

    // New mutations after destroy must NOT land in the sink (it's
    // detached + emptied; new entries would re-grow it if subscription
    // was still active).
    system.facts.cartTotal = 999;
    await flushTick();
    expect(sink.toJSON().entries.length).toBe(0);

    system.destroy();
  });

  it("clear() empties the ledger and resets seq", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    expect(ledger.query().length).toBeGreaterThan(0);

    ledger.clear();
    expect(ledger.query()).toHaveLength(0);

    system.destroy();
  });
});

// ============================================================================
// PII redaction
// ============================================================================

describe("createAuditLedger — PII redaction", () => {
  function piiModule() {
    // TODO(directive-2): this module declares tags, which 2.0 checks only when the system configures meta(); add `meta: meta()` from "@directive-run/core/meta" to every createSystem built from it
    return createModule("pii", {
      schema: {
        facts: {
          email: t.string().meta({ tags: ["pii"] }),
          public: t.string(),
        },
        derivations: {},
        events: {},
        requirements: {},
      },
      init: (facts) => {
        facts.email = "alice@example.com";
        facts.public = "public-value";
      },
    });
  }

  it("redacts pii-tagged fact values by default", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: piiModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    system.facts.email = "bob@example.com";
    system.facts.public = "another-value";
    await flushTick();

    const emailEntries = ledger.forFact("email");
    expect(emailEntries.length).toBeGreaterThan(0);
    let sawAPrior = false;
    for (const e of emailEntries) {
      if (e.kind !== "fact.change") continue;
      expect(e.next).toBe("[redacted]");
      // A value that was never there is not redacted into existence. The
      // first write of a key has no prior at all, and recording
      // `"[redacted]"` for it asserted a previous value the fact never held.
      if ("prior" in e && e.prior !== undefined) {
        expect(e.prior).toBe("[redacted]");
        sawAPrior = true;
      }
    }
    expect(sawAPrior).toBe(true);
    const firstWrite = emailEntries.at(-1);
    expect(firstWrite?.kind).toBe("fact.change");
    expect((firstWrite as { prior?: unknown }).prior).toBeUndefined();

    // Non-PII facts NOT redacted
    const publicEntries = ledger.forFact("public");
    const p = publicEntries.find((e) => e.kind === "fact.change") as
      | Extract<AuditEntry, { kind: "fact.change" }>
      | undefined;
    expect(p?.next).toBe("another-value");

    system.destroy();
  });

  it("capturePII: true opts out of redaction", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    const ledger = createAuditLedger({ capturePII: true });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    // TODO(directive-2): added meta() because createAuditLedger() is used in tests/plugins/audit-ledger.test.ts (and 2 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: piiModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    system.facts.email = "carol@example.com";
    await flushTick();

    const emailEntries = ledger.forFact("email");
    const e = emailEntries.find((x) => x.kind === "fact.change") as
      | Extract<AuditEntry, { kind: "fact.change" }>
      | undefined;
    expect(e?.next).toBe("carol@example.com");

    system.destroy();
  });
});

// ============================================================================
// whenSpec PII redaction
// ============================================================================

describe("createAuditLedger — whenSpec PII operand redaction", () => {
  function piiConstraintModule() {
    // TODO(directive-2): this module declares tags, which 2.0 checks only when the system configures meta(); add `meta: meta()` from "@directive-run/core/meta" to every createSystem built from it
    // TODO(directive-2): constraint data `when` needs predicates() on the system it runs on; add `predicates: predicates()` from "@directive-run/core/predicates" to that createSystem
    return createModule("pii-when", {
      schema: {
        facts: {
          email: t.string().meta({ tags: ["pii"] }),
          cartTotal: t.number(),
        },
        derivations: {},
        events: {},
        requirements: { CHECKOUT: {} },
      },
      init: (facts) => {
        facts.email = "noone@nowhere.com";
        facts.cartTotal = 0;
      },
      constraints: {
        emailGated: {
          // Literal operand sitting on a PII-tagged fact — without
          // the C2 fix this would leak into every audit entry.
          when: { email: { $eq: "alice@x.com" } },
          require: { type: "CHECKOUT" },
        },
      },
    });
  }

  it("redacts literal operands at pii-tagged fact paths in cached whenSpec", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: piiConstraintModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    const evals = ledger.query({ kind: "constraint.evaluate" });
    expect(evals.length).toBeGreaterThan(0);
    const e = evals[0] as Extract<AuditEntry, { kind: "constraint.evaluate" }>;
    expect(e.whenSpec).toBeDefined();
    // The original literal "alice@x.com" must be redacted in the cache.
    const spec = e.whenSpec as { email: { $eq: unknown } };
    expect(spec.email.$eq).toBe("[redacted]");

    system.destroy();
  });

  it("does NOT redact operands on non-pii facts", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: piiConstraintModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    // Cart-total is not pii-tagged; operands on it should remain.
    // Inspect the cached spec via the entry's whenSpec.
    const evals = ledger.query({ kind: "constraint.evaluate" });
    const e = evals[0] as Extract<AuditEntry, { kind: "constraint.evaluate" }>;
    const spec = e.whenSpec as { email: { $eq: unknown } };
    // email is redacted, cartTotal would not be — only the email
    // operand should change.
    expect(spec.email.$eq).toBe("[redacted]");

    system.destroy();
  });

  it("capturePII: true leaves whenSpec operands unredacted", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    const ledger = createAuditLedger({ capturePII: true });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    // TODO(directive-2): added meta() because createAuditLedger() is used in tests/plugins/audit-ledger.test.ts (and 2 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: piiConstraintModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    const evals = ledger.query({ kind: "constraint.evaluate" });
    const e = evals[0] as Extract<AuditEntry, { kind: "constraint.evaluate" }>;
    const spec = e.whenSpec as { email: { $eq: unknown } };
    expect(spec.email.$eq).toBe("alice@x.com");

    system.destroy();
  });
});

// ============================================================================
// immutable entries
// ============================================================================

describe("createAuditLedger — frozen entries", () => {
  it("freezes entries at write time — in-process mutation throws", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    const entries = ledger.query();
    expect(entries.length).toBeGreaterThan(0);
    const entry = entries[0]!;

    // Vitest runs in strict mode — mutating a frozen object throws.
    expect(() => {
      (entry as { kind: string }).kind = "x";
    }).toThrow(TypeError);

    system.destroy();
  });

  it("freezes top-level whenExplain clauses (depth 2)", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 75;
    await new Promise((r) => setTimeout(r, 0));

    const evals = ledger.query({ kind: "constraint.evaluate" });
    const evalEntry = evals.find(
      (e) =>
        e.kind === "constraint.evaluate" &&
        Array.isArray(e.whenExplain) &&
        e.whenExplain.length > 0,
    ) as Extract<AuditEntry, { kind: "constraint.evaluate" }> | undefined;
    expect(evalEntry).toBeDefined();
    const clause = evalEntry!.whenExplain![0]!;
    expect(() => {
      (clause as { path: string }).path = "x";
    }).toThrow(TypeError);

    system.destroy();
  });
});

// ============================================================================
// whenSpec cache invalidation on assign()
// ============================================================================

describe("createAuditLedger — whenSpec cache refreshes on assign", () => {
  it("captures the NEW whenSpec after constraints.assign(), not the stale one", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
      dynamic: dynamic(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    // Sanity: the original spec is captured.
    const before = ledger.query({
      kind: "constraint.evaluate",
      constraintId: "canCheckout",
    });
    expect(before.length).toBeGreaterThan(0);
    const beforeEntry = before[0] as Extract<
      AuditEntry,
      { kind: "constraint.evaluate" }
    >;
    expect(beforeEntry.whenSpec).toBeDefined();

    // Dynamically assign() a new spec.
    system.constraints.assign("canCheckout", {
      when: { cartTotal: { $gte: 999 } },
      require: { type: "CHECKOUT" },
    });
    ledger.clear();

    // Trigger a new evaluate by mutating a fact.
    system.facts.cartTotal = 1000;
    await new Promise((r) => setTimeout(r, 0));

    const after = ledger.query({
      kind: "constraint.evaluate",
      constraintId: "canCheckout",
    });
    expect(after.length).toBeGreaterThan(0);
    const afterEntry = after[0] as Extract<
      AuditEntry,
      { kind: "constraint.evaluate" }
    >;
    expect(afterEntry.whenSpec).toBeDefined();
    // The NEW spec has cartTotal.$gte = 999; the OLD spec had region.
    const newSpec = afterEntry.whenSpec as {
      cartTotal?: { $gte?: number };
      region?: unknown;
    };
    expect(newSpec.cartTotal?.$gte).toBe(999);
    expect(newSpec.region).toBeUndefined();

    system.destroy();
  });
});

// ============================================================================
// erase()
// ============================================================================

describe("createAuditLedger — per-subject erase()", () => {
  it("replaces matching entries with tombstones and emits a chained marker", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 50;
    system.facts.cartTotal = 100;
    await new Promise((r) => setTimeout(r, 0));

    const before = ledger.forFact("cartTotal").length;
    expect(before).toBeGreaterThan(0);

    // erase returns `markerEntry` (the chained summary), not
    // `tombstone` — N per-entry tombstones live in the sink itself.
    const { erased, markerEntry } = ledger.erase({ factPath: "cartTotal" });
    expect(erased).toBeGreaterThan(0);
    expect(markerEntry).not.toBeNull();
    expect(markerEntry!.kind).toBe("system.subject-erased");

    // Subject-erased marker is recorded in the chain.
    const markers = ledger.query({ kind: "system.subject-erased" });
    expect(markers.length).toBe(1);

    // Erased entries are now tombstones, not fact.change.
    const tombstones = ledger.query({ kind: "system.entry-erased" });
    expect(tombstones.length).toBe(erased);

    system.destroy();
  });

  it("verify() recognizes tombstones as legitimate breaks", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 25;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 75;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 125;
    await new Promise((r) => setTimeout(r, 0));

    // Pre-erase: chain should verify clean.
    const before = ledger.verify();
    expect(before.valid).toBe(true);

    // Erase the middle cartTotal entry (the 75 one).
    const { erased } = ledger.erase({
      factPath: "cartTotal",
      changedBetween: [0, Date.now()],
    });
    expect(erased).toBeGreaterThan(0);

    // After erasure: verify() still reports valid:true and surfaces
    // the erased seqs in erasedSeqs rather than as tamper.
    const after = ledger.verify();
    expect(after.valid).toBe(true);
    if (after.valid) {
      expect(after.erasedSeqs).toBeDefined();
      expect(after.erasedSeqs!.length).toBe(erased);
      expect(after.entryCount).toBeGreaterThan(0);
    }

    system.destroy();
  });

  it("verify() still detects REAL tamper even when tombstones are present", async () => {
    // Use a sink wrapper to simulate persisted-bytes tampering on an
    // entry that has nothing to do with erasure.
    const realSink = memorySink();
    let swap: ((entries: AuditEntry[]) => void) | null = null;
    const sink: typeof realSink = {
      ...realSink,
      query: realSink.query.bind(realSink),
      recent: realSink.recent.bind(realSink),
      forFact: realSink.forFact.bind(realSink),
      forConstraint: realSink.forConstraint.bind(realSink),
      write: realSink.write.bind(realSink),
      clear: realSink.clear.bind(realSink),
      destroy: realSink.destroy.bind(realSink),
      erase: realSink.erase?.bind(realSink),
      onTruncate: realSink.onTruncate?.bind(realSink),
      toJSON: () => {
        const out = realSink.toJSON();
        if (swap) {
          const cloned = JSON.parse(JSON.stringify(out)) as typeof out;
          swap(cloned.entries as AuditEntry[]);
          return cloned;
        }
        return out;
      },
    };
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger({ sink });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 25;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 75;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 125;
    await new Promise((r) => setTimeout(r, 0));

    // Erase one fact-change entry.
    ledger.erase({ factPath: "cartTotal" });

    // Tamper with an EARLY entry (system.start) — has nothing to do
    // with the erasure window. Not `system.init`: plugin init is async, so
    // where it lands relative to the first constraint evaluation depends
    // on microtask timing, and it can land directly before a tombstone,
    // which `verify()` does not yet check (see the `it.fails` below).
    swap = (entries) => {
      const startIdx = entries.findIndex((e) => e.kind === "system.start");
      if (startIdx >= 0 && entries[startIdx]) {
        (entries[startIdx] as { kind: string }).kind = "fact.change";
      }
    };

    const after = ledger.verify();
    expect(after.valid).toBe(false);
    if (!after.valid) {
      expect(after.brokenAt).toBeGreaterThanOrEqual(0);
    }

    system.destroy();
  });

  // KNOWN GAP, pinned so it is tracked: tampering with the entry directly
  // before a tombstone passes `verify()`. Found while changing reconcile
  // timing moved `system.init` into that slot; it reproduces with the old
  // timing too, on whichever entry sits there. Remove `.fails` when fixed.
  //
  // L12-pre (the L12 RFC's U11): this was `it.fails`, which also passed on
  // an engine with no `memorySink` at all, since any throw satisfied it. It
  // now asserts 1.35's outcome in a plain test: the tamper verifies. Row (by)
  // (approved, built in L12c) turns it round with a signed entry.
  it("verify() misses a tamper of the entry just before a tombstone (known gap, pinned)", async () => {
    const realSink = memorySink();
    let swap: ((entries: AuditEntry[]) => void) | null = null;
    const sink: typeof realSink = {
      ...realSink,
      query: realSink.query.bind(realSink),
      recent: realSink.recent.bind(realSink),
      forFact: realSink.forFact.bind(realSink),
      forConstraint: realSink.forConstraint.bind(realSink),
      write: realSink.write.bind(realSink),
      clear: realSink.clear.bind(realSink),
      destroy: realSink.destroy.bind(realSink),
      erase: realSink.erase?.bind(realSink),
      onTruncate: realSink.onTruncate?.bind(realSink),
      toJSON: () => {
        const out = realSink.toJSON();
        if (swap) {
          const cloned = JSON.parse(JSON.stringify(out)) as typeof out;
          swap(cloned.entries as AuditEntry[]);

          return cloned;
        }

        return out;
      },
    };
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger({ sink });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 25;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 75;
    await new Promise((r) => setTimeout(r, 0));
    ledger.erase({ factPath: "cartTotal" });

    swap = (entries) => {
      const tomb = entries.findIndex(
        (e, i) => i > 0 && e.kind === "system.entry-erased",
      );
      const before = entries[tomb - 1];
      if (before) {
        (before as { kind: string }).kind = "fact.change";
      }
    };

    // The swap really edited the entry before the tombstone.
    const exported = sink.toJSON().entries as AuditEntry[];
    const tomb = exported.findIndex(
      (e, i) => i > 0 && e.kind === "system.entry-erased",
    );
    expect(tomb).toBeGreaterThan(0);
    expect(exported[tomb - 1]?.kind).toBe("fact.change");
    const original = realSink.toJSON().entries as AuditEntry[];
    expect(original[tomb - 1]?.kind).not.toBe("fact.change");
    expect(ledger.verify().valid).toBe(true);
    system.destroy();
  });

  it("verify() reports an unknown hashAlgo rather than throwing", () => {
    const sink = memorySink();
    // Genesis entry with a bogus hashAlgo.
    sink.write({
      seq: 0,
      ts: 0,
      kind: "fact.change",
      key: "x",
      prior: null,
      next: 1,
      prevHash: null,
      hashAlgo: "unknown-algo" as "djb2-1",
    } as AuditEntry);

    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger({ sink });
    // It used to throw. An auditor asking whether a record is intact should
    // get an answer — and one row written under an algorithm this version does
    // not know is a reason to say no, not a reason to say nothing.
    const verdict = ledger.verify();
    expect(verdict.valid).toBe(false);
    if (!verdict.valid) {
      expect(verdict.reason).toMatch(/unknown hashAlgo/i);
    }
  });

  it("erase marker uses filterHash + filterShape — no raw PII", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    // Mutate the PII-suggestively-named field to guarantee the filter
    // matches at least one entry — a 0-match erase emits no marker at
    // all, so there would be nothing to inspect. We still verify the raw
    // filter value never lands in the marker payload.
    system.facts.cartTotal = 100;
    system.facts.region = "EU";
    await new Promise((r) => setTimeout(r, 0));

    // factPath is technically `cartTotal` here — keep a PII-looking
    // *value* in the filterHash test, but match a real key so a marker
    // emits and we can inspect its serialized form.
    ledger.erase({ factPath: "cartTotal" });

    const markers = ledger.query({ kind: "system.subject-erased" });
    expect(markers.length).toBe(1);
    const m = markers[0] as Extract<
      AuditEntry,
      { kind: "system.subject-erased" }
    >;
    // No raw filter blob in any field — only the hash + shape.
    expect(typeof m.filterHash).toBe("string");
    expect(m.filterHash.length).toBeGreaterThan(0);
    expect(m.filterShape).toEqual({
      factPath: true,
      constraintId: false,
      kind: undefined,
      changedBetween: undefined,
    });

    system.destroy();
  });

  it("erase marker filterShape marks changedBetween as '[range]' without values", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 100;
    await new Promise((r) => setTimeout(r, 0));

    ledger.erase({ changedBetween: [0, Date.now()] });
    const markers = ledger.query({ kind: "system.subject-erased" });
    const m = markers[0] as Extract<
      AuditEntry,
      { kind: "system.subject-erased" }
    >;
    expect(m.filterShape.changedBetween).toBe("[range]");

    system.destroy();
  });
});

// ============================================================================
// snapshot / history navigate lifecycle
// ============================================================================

describe("createAuditLedger — snapshot / history.navigate lifecycle", () => {
  it("captures system.snapshot when a snapshot is taken", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      history: history({ maxSnapshots: 10 }),
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    // Each fact change triggers an automatic snapshot when history is on.
    system.facts.cartTotal = 50;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 75;
    await new Promise((r) => setTimeout(r, 0));

    const snaps = ledger.query({ kind: "system.snapshot" });
    expect(snaps.length).toBeGreaterThan(0);
    const s = snaps[0] as Extract<AuditEntry, { kind: "system.snapshot" }>;
    expect(typeof s.snapshotId).toBe("number");
    expect(typeof s.trigger).toBe("string");

    system.destroy();
  });

  it("captures system.history.navigate on goBack", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      history: history({ maxSnapshots: 10 }),
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 50;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 100;
    await new Promise((r) => setTimeout(r, 0));

    system.history?.goBack();
    await new Promise((r) => setTimeout(r, 0));

    const navs = ledger.query({ kind: "system.history.navigate" });
    expect(navs.length).toBeGreaterThan(0);
    const n = navs[0] as Extract<
      AuditEntry,
      { kind: "system.history.navigate" }
    >;
    expect(typeof n.from).toBe("number");
    expect(typeof n.to).toBe("number");

    system.destroy();
  });
});

// ============================================================================
// function-form whenSource
// ============================================================================

describe("createAuditLedger — function-form whenSource (M22, N5)", () => {
  it("captures a sourceHash (not raw source) for function-form constraints", async () => {
    const fnModule = createModule("fn-when", {
      schema: {
        facts: {
          x: t.number(),
        },
        derivations: {},
        events: {},
        requirements: { GO: {} },
      },
      init: (facts) => {
        facts.x = 0;
      },
      constraints: {
        fnFormed: {
          when: (facts) => facts.x > 10,
          require: { type: "GO" },
        },
      },
    });
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: fnModule,
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    const evals = ledger.query({
      kind: "constraint.evaluate",
      constraintId: "fnFormed",
    });
    expect(evals.length).toBeGreaterThan(0);
    const e = evals[0] as Extract<AuditEntry, { kind: "constraint.evaluate" }>;
    // No whenSpec for function-form constraints…
    expect(e.whenSpec).toBeUndefined();
    // …but a sourceHash is captured (NOT the source itself).
    expect(e.whenSource).toBeDefined();
    expect(e.whenSource?.kind).toBe("function");
    expect(typeof e.whenSource?.sourceHash).toBe("string");
    expect(e.whenSource?.sourceHash.length).toBeGreaterThan(0);
    // Regression guard: the legacy `preview` field must not be present.
    expect(
      (e.whenSource as unknown as { preview?: unknown }).preview,
    ).toBeUndefined();

    system.destroy();
  });

  it("N5: secret in closure body is NOT leaked into the audit entry", async () => {
    // Construct a function-form constraint whose source contains a
    // distinct, recognizable "secret" string. After capture, the
    // serialized audit entry must NOT contain that string anywhere —
    // the whole point of hashing the source instead of slicing it.
    const API_KEY_SENTINEL = "sk-live-CANARY-12345";

    const secretFnModule = createModule("secret-fn-when", {
      schema: {
        facts: {
          x: t.number(),
        },
        derivations: {},
        events: {},
        requirements: { GO: {} },
      },
      init: (facts) => {
        facts.x = 0;
      },
      constraints: {
        secretGated: {
          // Inline secret in the function body — exactly the kind of
          // pattern that would leak via a preview field.
          when: (facts) => {
            const apiKey = API_KEY_SENTINEL;

            return facts.x > 0 && apiKey.length > 0;
          },
          require: { type: "GO" },
        },
      },
    });

    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: secretFnModule,
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    const evals = ledger.query({
      kind: "constraint.evaluate",
      constraintId: "secretGated",
    });
    expect(evals.length).toBeGreaterThan(0);
    const e = evals[0] as Extract<AuditEntry, { kind: "constraint.evaluate" }>;

    // sourceHash is present…
    expect(e.whenSource?.sourceHash).toBeDefined();
    expect(typeof e.whenSource?.sourceHash).toBe("string");

    // …but the secret literal is nowhere in the serialized entry.
    const serialized = JSON.stringify(e);
    expect(serialized).not.toContain(API_KEY_SENTINEL);
    expect(serialized).not.toContain("CANARY");
    expect(serialized).not.toContain("apiKey");
  });
});

// ============================================================================
// truncation marker
// ============================================================================

describe("createAuditLedger — truncation marker", () => {
  it("emits system.truncated BEFORE the oldest entry is dropped", async () => {
    // Tight capacity so we overflow on a small number of entries.
    const sink = memorySink({ capacity: 4 });
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger({ sink });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    // Cause lots of fact changes to overflow capacity.
    for (let i = 0; i < 20; i++) {
      system.facts.cartTotal = i;
    }
    await new Promise((r) => setTimeout(r, 0));

    const truncs = ledger.query({ kind: "system.truncated" });
    expect(truncs.length).toBeGreaterThan(0);
    const t0 = truncs[0] as Extract<AuditEntry, { kind: "system.truncated" }>;
    expect(typeof t0.droppedSeq).toBe("number");
    expect(t0.droppedCount).toBeGreaterThan(0);

    system.destroy();
  });
});

// ============================================================================
// hashAlgo on every entry
// ============================================================================

describe("createAuditLedger — hashAlgo canonicalization tag", () => {
  it("stamps hashAlgo: 'djb2-1' on every entry", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 50;
    await new Promise((r) => setTimeout(r, 0));

    const entries = ledger.query();
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect((e as { hashAlgo: string }).hashAlgo).toBe("djb2-1");
    }

    system.destroy();
  });
});

// ============================================================================
// schemaVersion on every entry
// ============================================================================

describe("createAuditLedger — schemaVersion", () => {
  it("stamps the current schemaVersion on every entry", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 50;
    await new Promise((r) => setTimeout(r, 0));

    const entries = ledger.query();
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect((e as { schemaVersion: number }).schemaVersion).toBe(2);
    }

    system.destroy();
  });

  it("schemaVersion survives erasure — tombstones carry it forward", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 50;
    await new Promise((r) => setTimeout(r, 0));

    ledger.erase({ factPath: "cartTotal" });

    const tombstones = ledger.query({ kind: "system.entry-erased" });
    expect(tombstones.length).toBeGreaterThan(0);
    for (const t of tombstones) {
      expect((t as { schemaVersion: number }).schemaVersion).toBe(2);
    }

    system.destroy();
  });
});

// ============================================================================
// tombstone forgery detection via internal sentinel
// ============================================================================

describe("createAuditLedger — N7 tombstone forgery detection", () => {
  it("verify() flags forged tombstone (sink.write of system.entry-erased) as tamper", async () => {
    const sink = memorySink();
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger({ sink });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 25;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 75;
    await new Promise((r) => setTimeout(r, 0));

    // Pre-forgery: chain verifies clean.
    expect(ledger.verify().valid).toBe(true);

    // Attacker holding a `sink` reference forges a tombstone entry
    // directly — exactly the pattern that would mask real tampering as
    // legitimate erasure under current semantics.
    sink.write({
      seq: 99,
      ts: Date.now(),
      kind: "system.entry-erased",
      prevHash: "deadbeef",
      hashAlgo: "djb2-1",
      schemaVersion: 1,
      originalKind: "fact.change",
      erasedAt: Date.now(),
      // NOTE: not written through `ledger.erase()`, so the runtime has no
      // record of having minted it.
    } as unknown as AuditEntry);

    const after = ledger.verify();
    // Named rather than rejected. This used to return `valid: false`, and
    // that was changed deliberately: the mark saying "the runtime wrote this"
    // lives in memory against the entry object and does not survive being
    // stored, so an honest ledger looks identical to a forged one as soon as
    // its entries have been anywhere. Deciding the verdict on it accused a
    // live ledger over any persisting sink of forging its own erasures, and
    // accused a ledger resumed from an export the moment it wrote anything.
    //
    // Tampering with an entry's contents still breaks the chain and still
    // returns `valid: false`. This is the narrower claim that an appended
    // tombstone cannot be told apart from a recorded one.
    expect(after.valid).toBe(true);
    if (after.valid) {
      expect(after.unmarkedTombstoneSeqs).toContain(99);
    }

    system.destroy();
  });

  it("legitimate ledger.erase() tombstones still pass verify (sentinel present)", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 25;
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 75;
    await new Promise((r) => setTimeout(r, 0));

    ledger.erase({ factPath: "cartTotal" });
    const result = ledger.verify();
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect((result.erasedSeqs ?? []).length).toBeGreaterThan(0);
    }

    system.destroy();
  });

  it("__internal sentinel is stripped from query/toJSON/recent/forFact public reads", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    system.facts.cartTotal = 50;
    await new Promise((r) => setTimeout(r, 0));

    ledger.erase({ factPath: "cartTotal" });

    const all = [
      ...ledger.query(),
      ...ledger.recent(100),
      ...ledger.forFact("cartTotal"),
      ...ledger.toJSON().entries,
    ];
    expect(all.length).toBeGreaterThan(0);
    for (const e of all) {
      expect((e as { __internal?: unknown }).__internal).toBeUndefined();
    }

    system.destroy();
  });
});

// ============================================================================
// erasedSeqs deduplication for adjacent tombstones
// ============================================================================

describe("createAuditLedger — erasedSeqs dedupes adjacent tombstones", () => {
  it("two consecutive erasures yield each seq exactly once in erasedSeqs", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));
    // Two consecutive fact.change entries — same key, adjacent in the
    // sink — guarantees adjacent tombstones after erase().
    system.facts.cartTotal = 10;
    system.facts.cartTotal = 20;
    system.facts.cartTotal = 30;
    await new Promise((r) => setTimeout(r, 0));

    const { erased } = ledger.erase({ factPath: "cartTotal" });
    expect(erased).toBeGreaterThanOrEqual(2);

    const result = ledger.verify();
    expect(result.valid).toBe(true);
    if (result.valid && result.erasedSeqs) {
      const set = new Set(result.erasedSeqs);
      expect(set.size).toBe(result.erasedSeqs.length);
    }

    system.destroy();
  });
});

// ============================================================================
// erase() 0-match guard
// ============================================================================

describe("createAuditLedger — erase() 0-match guard", () => {
  it("erase() with no matches returns { erased: 0, markerEntry: null } and emits no marker", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: makeModule(),
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await new Promise((r) => setTimeout(r, 0));

    const before = ledger.query({ kind: "system.subject-erased" }).length;
    const result = ledger.erase({
      kind: "constraint.evaluate",
      factPath: "nonexistent-key",
    });

    expect(result.erased).toBe(0);
    expect(result.markerEntry).toBeNull();

    const after = ledger.query({ kind: "system.subject-erased" }).length;
    expect(after).toBe(before);

    system.destroy();
  });
});

describe("the ledger does not alter the system it audits", () => {
  it("leaves a fact's own object untouched", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    const mod = createModule("obj", {
      schema: { facts: { user: t.object<{ profile: { email: string } }>() } },
      init: (facts) => {
        facts.user = { profile: { email: "a@b.c" } };
      },
    });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: mod,
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    // Written outside a batch, which is the path the ledger sees today.
    system.facts.user = { profile: { email: "c@d.e" } };
    await flushTick();

    // Recording a value must not change it. `freezeEntry` froze whatever it
    // was handed, and what it was handed was the application's own object — so
    // installing the audit plugin froze application state, and reading a
    // nested property then threw a proxy invariant error. An audit control
    // that breaks the system it audits is not deployable.
    expect(Object.isFrozen(system.facts.user)).toBe(false);
    expect(
      () => (system.facts.user as { profile: { email: string } }).profile,
    ).not.toThrow();

    system.destroy();
    ledger.destroy();
  });

  it("keeps the value it recorded even if the caller mutates theirs afterwards", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    const mod = createModule("mut", {
      schema: { facts: { payload: t.object<{ amount: number }>() } },
      init: (facts) => {
        facts.payload = { amount: 10 };
      },
    });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: mod,
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    system.facts.payload = { amount: 10 };
    await flushTick();

    const held = system.facts.payload as { amount: number };
    held.amount = 999;

    // The freeze existed to stop exactly this — a value mutated after it was
    // recorded, changing what the record says. Holding a copy gives that
    // guarantee without reaching into the caller's object to get it.
    const row = ledger
      .query()
      .find(
        (e: AuditEntry) =>
          e.kind === "fact.change" && (e as { key: string }).key === "payload",
      );
    expect((row as { next: { amount: number } }).next.amount).toBe(10);

    system.destroy();
    ledger.destroy();
  });
});

describe("an exported ledger verifies", () => {
  it("survives a JSON round trip", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    const mod = createModule("export", {
      schema: { facts: { seen: t.number(), unset: t.string() } },
      init: (facts) => {
        facts.seen = 0;
      },
    });
    // TODO(directive-2): added predicates() because constraint data `when` is used in tests/plugins/audit-ledger.test.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: mod,
      plugins: [ledger.plugin],
      predicates: predicates(),
      inspect: inspect(),
      observe: observe(),
      meta: meta(),
    });
    system.start();
    await flushTick();
    // `unset` was never written, so this write's `prior` is `undefined` — the
    // shape that does not survive `JSON.stringify`.
    system.facts.unset = "first";
    await flushTick();
    system.facts.seen = 50;
    await flushTick();

    expect(ledger.verify().valid).toBe(true);

    // The chain is hashed over a stable stringification that encodes a
    // present-but-undefined key; `JSON.stringify` drops it. The first write of
    // any fact carries `prior: undefined`, so every export re-hashed
    // differently from the live entry — an auditor exporting the trail was
    // told it had been altered, by the tool whose whole job is to answer that
    // question.
    const exported = JSON.parse(JSON.stringify(ledger.toJSON())) as {
      entries: AuditEntry[];
    };
    const reloaded = memorySink();
    for (const entry of exported.entries) {
      reloaded.write(entry);
    }
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const replay = createAuditLedger({ sink: reloaded });

    expect(replay.verify().valid).toBe(true);

    system.destroy();
    ledger.destroy();
    replay.destroy();
  });
});
