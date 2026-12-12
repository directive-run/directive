// Ported from packages/core/src/plugins/__tests__/audit-ledger-forgery.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

import { createModule, createSystem, t } from "@directive-run/core";
import {
  type AuditEntry,
  createAuditLedger,
  memorySink,
} from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { meta } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";
import { describe, expect, it, vi } from "vitest";

/**
 * Four ways the record could be made to lie, each cheap enough to be worth
 * closing.
 *
 * None of this makes an in-memory ring buffer evidentiary. The chain is
 * unkeyed, so anyone who can reach the buffer can recompute it — see the
 * threat model. What these close is the case where a correct-looking answer is
 * produced for free.
 */

function makeSystem(ledger: ReturnType<typeof createAuditLedger>) {
  const mod = createModule("m", {
    schema: { facts: { n: t.number() } },
    init: (facts) => {
      facts.n = 0;
    },
  });

  // TODO(directive-2): added inspect() because createAuditLedger() is used in tests/plugins/audit-ledger-forgery.test.ts (and 10 more) and could not be traced to one system; remove if this system never uses it
  // TODO(directive-2): added observe() because createAuditLedger() is used in tests/plugins/audit-ledger-forgery.test.ts (and 10 more) and could not be traced to one system; remove if this system never uses it
  // TODO(directive-2): added meta() because createAuditLedger() is used in tests/plugins/audit-ledger-forgery.test.ts (and 10 more) and could not be traced to one system; remove if this system never uses it
  return createSystem({
    module: mod,
    plugins: [ledger.plugin],
    inspect: inspect(),
    observe: observe(),
    meta: meta(),
  });
}

describe("the record under forgery", () => {
  it("does not accept an appended marker as an account of a trimmed prefix", () => {
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger({ sink: memorySink({ capacity: 1000 }) });
    const system = makeSystem(ledger);
    system.start();
    for (let i = 1; i <= 15; i++) {
      system.facts.n = i;
    }

    const exported = JSON.parse(JSON.stringify(ledger.toJSON())) as {
      entries: AuditEntry[];
    };
    // Trim the prefix, then append a truncation marker so the gap reads as
    // ordinary rotation. The marker is an ordinary chained entry, so minting
    // one costs nothing unless it has to bear a sentinel.
    const trimmed = memorySink();
    for (const entry of exported.entries.slice(5)) {
      trimmed.write(entry);
    }
    const tip = exported.entries.at(-1)!;
    trimmed.write({
      kind: "system.truncated",
      droppedSeq: 0,
      droppedCount: 5,
      seq: tip.seq + 1,
      ts: tip.ts,
      prevHash: null,
      hashAlgo: "djb2-1",
      schemaVersion: 2,
    } as unknown as AuditEntry);

    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const reader = createAuditLedger({ sink: trimmed });
    const verdict = reader.verify();
    if (verdict.valid) {
      expect(verdict.windowStartSeq).toBe(5);
      expect(verdict.truncationExplained).toBe(false);
    }

    reader.destroy();
    system.destroy();
    ledger.destroy();
  });

  it("does not let an entry with no origin answer to an origin query", () => {
    const sink = memorySink();
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const appended = createAuditLedger({ sink });
    sink.write({
      kind: "fact.change",
      key: "n",
      prior: 1,
      next: 999,
      seq: 0,
      ts: 0,
      prevHash: null,
      hashAlgo: "djb2-1",
      schemaVersion: 2,
    } as unknown as AuditEntry);

    // An entry claiming the current schema with no origin did not come from
    // the runtime. Answering to "authored" would let it hide among the
    // program's own writes.
    expect(appended.query({ kind: "fact.change", origin: "authored" })).toEqual(
      [],
    );

    // A genuine schema-1 entry is different: replayed writes were not recorded
    // at all under that schema, so an absent origin does mean the program made
    // it.
    sink.write({
      kind: "fact.change",
      key: "n",
      prior: 1,
      next: 2,
      seq: 1,
      ts: 0,
      prevHash: null,
      hashAlgo: "djb2-1",
      schemaVersion: 1,
    } as unknown as AuditEntry);
    expect(
      appended.query({ kind: "fact.change", origin: "authored" }),
    ).toHaveLength(1);

    appended.destroy();
  });

  it("does not chain the next entry onto one the sink refused", () => {
    // A sink can fail. Advancing the chain pointer before the write meant the
    // next entry pointed at a hash no stored entry carried, so the ledger
    // reported itself tampered from then on — and `verify()` stops at the
    // first break, so everything after it went unexamined.
    const real = memorySink();
    let failNext = false;
    const sink: typeof real = {
      ...real,
      query: real.query.bind(real),
      recent: real.recent.bind(real),
      forFact: real.forFact.bind(real),
      forConstraint: real.forConstraint.bind(real),
      clear: real.clear.bind(real),
      destroy: real.destroy.bind(real),
      toJSON: real.toJSON.bind(real),
      onTruncate: real.onTruncate?.bind(real),
      write: (entry) => {
        if (failNext) {
          failNext = false;
          throw new Error("sink is full");
        }
        real.write(entry);
      },
    };
    const seen: number[] = [];
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger({
      sink,
      onWriteError: (_error, entry) => {
        seen.push(entry.seq);
      },
    });
    const system = makeSystem(ledger);
    system.start();
    system.facts.n = 1;

    failNext = true;
    system.facts.n = 2;

    system.facts.n = 3;
    system.facts.n = 4;

    // The dropped entry is reported rather than swallowed, and the chain
    // closes over the gap instead of breaking on it.
    expect(seen).toHaveLength(1);
    expect(ledger.verify().valid).toBe(true);

    system.destroy();
    ledger.destroy();
  });

  it("keeps a caller's filter out of the erasure record", () => {
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger();
    const system = makeSystem(ledger);
    system.start();
    system.facts.n = 1;

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // An erasure filter can arrive from a request body. The marker is frozen
    // and permanent, so anything copied into it verbatim stays there.
    const injected = "ssn=123-45-6789" as never;
    const result = ledger.erase({
      // `kind` takes a caller's values the same way `origin` does, and reaches
      // the same frozen marker.
      kind: ["fact.change", injected],
      origin: ["authored", injected],
    });
    errorSpy.mockRestore();

    const marker = result.markerEntry;
    if (marker && marker.kind === "system.subject-erased") {
      expect(JSON.stringify(marker.filterShape)).not.toContain("123-45-6789");
      expect(marker.filterShape.origin).toEqual(["authored"]);
      expect(marker.filterShape.kind).toEqual(["fact.change"]);
    }

    system.destroy();
    ledger.destroy();
  });

  it("reports a gap left by a refused entry rather than passing over it", () => {
    // Closing the chain over a refused entry is what stops one failed write
    // reporting the whole record as tampered. Done silently it trades a loud
    // wrong answer for a quiet one, so the gap is named.
    const real = memorySink();
    let failNext = false;
    const sink: typeof real = {
      ...real,
      query: real.query.bind(real),
      recent: real.recent.bind(real),
      forFact: real.forFact.bind(real),
      forConstraint: real.forConstraint.bind(real),
      clear: real.clear.bind(real),
      destroy: real.destroy.bind(real),
      toJSON: real.toJSON.bind(real),
      onTruncate: real.onTruncate?.bind(real),
      write: (entry) => {
        if (failNext) {
          failNext = false;
          throw new Error("sink is full");
        }
        real.write(entry);
      },
    };
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger({ sink, onWriteError: () => {} });
    const system = makeSystem(ledger);
    system.start();
    system.facts.n = 1;
    failNext = true;
    system.facts.n = 2;
    system.facts.n = 3;

    const verdict = ledger.verify();
    expect(verdict.valid).toBe(true);
    if (verdict.valid) {
      expect(verdict.missingSeqs?.length).toBe(1);
    }

    system.destroy();
    ledger.destroy();
  });

  it("does not let a redactor mint an entry kind of its choosing", () => {
    // `redact` is documented as a place to scrub values. It ran on the way to
    // being marked as this ledger's own, so a hook that rewrote `kind` could
    // turn an ordinary record into an erasure tombstone and have the ledger
    // vouch for it — `verify()` treats a tombstone as a legitimate chain
    // break.
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger({
      redact: (entry) =>
        ({
          ...entry,
          kind: "system.entry-erased",
          prevHash: "0000dead",
        }) as AuditEntry,
    });
    const system = makeSystem(ledger);
    system.start();
    system.facts.n = 1;
    system.facts.n = 2;

    const kinds = new Set(ledger.toJSON().entries.map((e) => e.kind));
    expect(kinds.has("system.entry-erased")).toBe(false);
    expect(ledger.verify().valid).toBe(true);

    system.destroy();
    ledger.destroy();
  });

  it("does not call a ledger's own erasure a forgery when the sink returns copies", () => {
    // The mark that says "the runtime wrote this" is held in memory, keyed by
    // the entry object. A sink that persists anything hands back equal values
    // rather than the same objects, so there are no marks to find.
    //
    // Asking the ledger whether it had ever minted, instead of asking the
    // entries, looked stronger — it closed a window where `clear()` left a
    // live ledger with nothing marked. But it made a live ledger over a
    // copying sink accuse its own erasures of forgery, which is every sink
    // that is not the in-memory one. Between missing a forgery and
    // manufacturing one, this reports what it can see.
    const real = memorySink();
    const copying: typeof real = {
      ...real,
      query: (f) => real.query(f).map((e) => ({ ...e })),
      recent: (n) => real.recent(n).map((e) => ({ ...e })),
      forFact: (p, o) => real.forFact(p, o).map((e) => ({ ...e })),
      forConstraint: (i, o) => real.forConstraint(i, o).map((e) => ({ ...e })),
      write: real.write.bind(real),
      clear: real.clear.bind(real),
      destroy: real.destroy.bind(real),
      erase: real.erase?.bind(real),
      onTruncate: real.onTruncate?.bind(real),
      toJSON: () => {
        const out = real.toJSON();

        return { ...out, entries: out.entries.map((e) => ({ ...e })) };
      },
    };
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger({ sink: copying });
    const system = makeSystem(ledger);
    system.start();
    system.facts.n = 1;
    system.facts.n = 2;
    ledger.erase({ factPath: "n" });

    const verdict = ledger.verify();
    expect(verdict.valid).toBe(true);
    if (verdict.valid) {
      // Nothing could be checked, and it says so rather than pretending.
      expect(verdict.marksChecked).toBe(false);
    }

    system.destroy();
    ledger.destroy();
  });

  it("names a tombstone it did not write, where the marks are visible", () => {
    const sink = memorySink();
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger({ sink });
    const system = makeSystem(ledger);
    system.start();
    system.facts.n = 1;
    system.facts.n = 2;

    sink.write({
      kind: "system.entry-erased",
      originalKind: "fact.change",
      erasedAt: 0,
      seq: 99,
      ts: 0,
      prevHash: "deadbeef",
      hashAlgo: "djb2-1",
      schemaVersion: 2,
    } as unknown as AuditEntry);

    const verdict = ledger.verify();
    // Reported, not fatal. Deciding the verdict on this was tried in both
    // directions and each accused an honest ledger — once every sink that
    // persists anything, once every restart from an export.
    expect(verdict.valid).toBe(true);
    if (verdict.valid) {
      expect(verdict.unmarkedTombstoneSeqs).toContain(99);
    }

    system.destroy();
    ledger.destroy();
  });

  it("counts every missing seq but does not enumerate an unbounded range", () => {
    // `verify()` is the forensics path and its input is routinely a file from
    // elsewhere. Enumerating every absent seq meant one row claiming a large
    // one allocated an entry per number — at 2^31 the verifier threw instead
    // of returning a verdict, which is a way to stop the check running at all.
    const sink = memorySink();
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const reader = createAuditLedger({ sink });
    sink.write({
      kind: "system.start",
      seq: 0,
      ts: 0,
      prevHash: null,
      hashAlgo: "djb2-1",
      schemaVersion: 2,
    } as unknown as AuditEntry);
    sink.write({
      kind: "system.stop",
      seq: 2 ** 31,
      ts: 0,
      prevHash: null,
      hashAlgo: "djb2-1",
      schemaVersion: 2,
    } as unknown as AuditEntry);

    const verdict = reader.verify();
    if (verdict.valid) {
      expect(verdict.missingSeqCount).toBe(2 ** 31 - 1);
      expect(verdict.missingSeqs?.length).toBeLessThanOrEqual(100);
    }

    reader.destroy();
  });

  it("never erases without recording why", () => {
    // The filter is hashed for the marker that accounts for the erasure, and
    // hashing walks it — a filter arriving from a request body can be a shared
    // reference graph that costs exponentially. Hashed after the tombstones
    // were written, a filter that blew up left the entries replaced and no
    // marker to say why. It is hashed first now, through the same projection
    // that bounds a fact payload, so the cost is bounded and the record of the
    // erasure is certain before any of it happens.
    // TODO(directive-2): createAuditLedger() needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
    // TODO(directive-2): createAuditLedger() needs observe() on the system it runs on; add `observe: observe()` from "@directive-run/core/observe" to that createSystem
    // TODO(directive-2): createAuditLedger() needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    const ledger = createAuditLedger();
    const system = makeSystem(ledger);
    system.start();
    system.facts.n = 1;
    system.facts.n = 2;

    let node: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 30; i++) {
      node = { a: node, b: node };
    }

    const startedAt = Date.now();
    ledger.erase({
      factPath: "n",
      ...(node as unknown as Record<string, never>),
    });
    expect(Date.now() - startedAt).toBeLessThan(1000);

    // Tombstones and the marker that accounts for them travel together.
    const entries = ledger.toJSON().entries;
    const tombstones = entries.filter((e) => e.kind === "system.entry-erased");
    const markers = entries.filter((e) => e.kind === "system.subject-erased");
    expect(tombstones.length > 0).toBe(markers.length > 0);

    system.destroy();
    ledger.destroy();
  });
});
