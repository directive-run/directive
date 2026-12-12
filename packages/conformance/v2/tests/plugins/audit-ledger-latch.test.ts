// Ported from packages/core/src/plugins/__tests__/audit-ledger-latch.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

/**
 * The ledger is the durable sink. Anything it writes raw is permanent, and
 * because the chain is hash-linked it cannot be edited out afterwards without
 * breaking the chain.
 *
 * Its pii set was built at attach and refreshed only from a plugin hook that
 * `registerModule` does not emit — so a module registered after start brought
 * facts the ledger never learned were tagged, and their values went into the
 * chain in the clear. The same function also cleared the set before asking what
 * to put in it, so one throw emptied it permanently.
 *
 * Both are the shape the fact-PII guardrail was restructured twice to remove,
 * still live in the more durable of the two sinks.
 */

import { createModule, createSystem, t } from "@directive-run/core";
import { createAuditLedger } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { meta as metaFeature } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";
import { describe, expect, it } from "vitest";

const flushTick = () => new Promise((r) => setTimeout(r, 0));

function baseModule() {
  return createModule("base", {
    schema: { facts: { plain: t.string() } },
    init: (facts) => {
      facts.plain = "";
    },
  });
}

function laterModule() {
  // TODO(directive-2): this module declares tags, which 2.0 checks only when the system configures meta(); add `meta: meta()` from "@directive-run/core/meta" to every createSystem built from it
  return createModule("later", {
    schema: { facts: { ssn: t.string().meta({ tags: ["pii"] }) } },
    init: (facts) => {
      facts.ssn = "";
    },
  });
}

describe("the ledger learns about facts tagged after it attached", () => {
  it("redacts a pii fact from a module registered after start", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    const system = createSystem({
      module: baseModule(),
      plugins: [ledger.plugin],
      inspect: inspect(),
      observe: observe(),
      meta: metaFeature(),
    });
    system.start();
    await flushTick();

    system.registerModule(laterModule());
    await flushTick();

    (system.facts as unknown as Record<string, unknown>).ssn = "123-45-6789";
    await flushTick();

    const entries = ledger.forFact("ssn");
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      if (e.kind === "fact.change") {
        expect(e.next).toBe("[redacted]");
        expect(JSON.stringify(e)).not.toContain("123-45-6789");
      }
    }

    system.stop();
  });

  it("does not stop redacting because one lookup failed", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    const system = createSystem({
      module: laterModule(),
      plugins: [ledger.plugin],
      inspect: inspect(),
      observe: observe(),
      meta: metaFeature(),
    });
    system.start();
    await flushTick();

    // A metadata lookup that throws once. Before, the set was cleared before
    // the call, so the throw left it empty for the life of the system.
    const meta = system.meta as unknown as {
      carriesTag: (k: string, i: string, t: string) => boolean | undefined;
    };
    const real = meta.carriesTag.bind(meta);
    let thrown = false;
    meta.carriesTag = (k, i, tag) => {
      if (!thrown) {
        thrown = true;
        throw new Error("lookup blew up");
      }

      return real(k, i, tag);
    };

    system.facts.ssn = "111-22-3333";
    await flushTick();
    meta.carriesTag = real;
    system.facts.ssn = "444-55-6666";
    await flushTick();

    const raw = JSON.stringify(ledger.forFact("ssn"));
    expect(raw).not.toContain("444-55-6666");

    system.stop();
  });
});

describe("a dotted fact key is not resolved to a different fact", () => {
  it("redacts a tagged key that contains a dot", async () => {
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `inspect: inspect()` from "@directive-run/core/inspect" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `observe: observe()` from "@directive-run/core/observe" to every system built from it
    // TODO(directive-2): createAuditLedger() also reaches code the codemod cannot trace (in tests/plugins/audit-ledger-latch.test.ts); add `meta: meta()` from "@directive-run/core/meta" to every system built from it
    const ledger = createAuditLedger();
    const system = createSystem({
      module: createModule("m", {
        schema: {
          facts: {
            user: t.string(),
            "user.email": t.string().meta({ tags: ["pii"] }),
          },
        },
        init: () => {},
      }),
      plugins: [ledger.plugin],
      inspect: inspect(),
      observe: observe(),
      meta: metaFeature(),
    });
    system.start();
    await flushTick();

    (system.facts as unknown as Record<string, unknown>)["user.email"] =
      "alice@example.com";
    await flushTick();

    // Resolving straight to the first segment would look up the untagged
    // `user` and let the address through into a chain that cannot be edited.
    expect(JSON.stringify(ledger.forFact("user.email"))).not.toContain(
      "alice@example.com",
    );

    system.stop();
  });
});
