// Ported from packages/core/src/core/__tests__/meta-query-timing.test.ts by packages/conformance/scripts/port.ts.
// Do not edit by hand: change the original and re-run the port.

/**
 * A plugin asking "does this carry pii?" during a fact write must be told about
 * the write it is being notified of.
 *
 * The unbatched path notified plugins and then invalidated the graph, so a
 * plugin reading metadata inside `onFactSet` saw the answer from before the
 * write it was reacting to. The batched path already invalidated first, so the
 * two disagreed with each other — a redactor got the right answer for a write
 * inside `system.batch()` and a stale one for the identical write outside it.
 *
 * The two tests below are the same scenario on the two paths. Before the fix
 * the batched one passed and the unbatched one did not.
 */

import { createModule, createSystem, t } from "@directive-run/core";
import type { Plugin } from "@directive-run/core";
import { meta } from "@directive-run/core/meta";
import { describe, expect, it } from "vitest";

/** A derivation that reads a tagged fact only while a gate is open. */
function gatedModule() {
  // TODO(directive-2): this module declares tags, which 2.0 checks only when the system configures meta(); add `meta: meta()` from "@directive-run/core/meta" to every createSystem built from it
  return createModule("m", {
    schema: {
      facts: {
        consented: t.boolean(),
        email: t.string().meta({ tags: ["pii"] }),
        unrelated: t.number(),
      },
      derivations: { shown: t.string() },
    },
    init: (facts) => {
      facts.consented = false;
      facts.email = "a@b.test";
      facts.unrelated = 0;
    },
    derive: {
      shown: (facts) => (facts.consented ? facts.email : ""),
    },
  });
}

/**
 * Records what `byTag("pii")` answered during each fact write.
 *
 * Both hooks, because a batched write never reaches `onFactSet` — the store
 * announces the whole batch through `onFactsBatch` instead. A plugin that
 * implements only the first is silent for every event-handler, effect and
 * hydrate write.
 */
function probe(seen: Map<string, string[]>): Plugin {
  function record(key: string): void {
    const system = probeSystem;
    if (!system) {
      return;
    }
    // TODO(directive-2): meta needs meta() on the system it runs on; add `meta: meta()` from "@directive-run/core/meta" to that createSystem
    seen.set(
      key,
      system.meta
        .byTag("pii")
        .map((m: { kind: string; id: string }) => `${m.kind}:${m.id}`)
        .sort(),
    );
  }

  return {
    name: "probe",
    onFactSet(key) {
      record(String(key));
    },
    onFactsBatch(changes) {
      for (const change of changes) {
        record(String(change.key));
      }
    },
    onInit(system) {
      probeSystem = system;
    },
  } as Plugin;
}

// biome-ignore lint/suspicious/noExplicitAny: test-local capture of the system
let probeSystem: any = null;

describe("metadata answers reflect the write being announced", () => {
  it("sees the derivation join the tagged set on the write that opens the gate", () => {
    const seen = new Map<string, string[]>();
    // TODO(directive-2): added meta() because meta is used in tests/core/meta-query-timing.test.ts and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: gatedModule(),
      plugins: [probe(seen)],
      meta: meta(),
    });
    system.start();

    // Opening the gate makes `shown` read `email`, so it starts carrying pii.
    system.facts.consented = true;

    expect(seen.get("consented")).toEqual(["derivation:shown", "fact:email"]);

    system.stop();
    probeSystem = null;
  });

  it("agrees with the batched path", () => {
    const seen = new Map<string, string[]>();
    // TODO(directive-2): added meta() because meta is used in tests/core/meta-query-timing.test.ts and could not be traced to one system; remove if this system never uses it
    const system = createSystem({
      module: gatedModule(),
      plugins: [probe(seen)],
      meta: meta(),
    });
    system.start();

    system.batch(() => {
      system.facts.consented = true;
    });

    expect(seen.get("consented")).toEqual(["derivation:shown", "fact:email"]);

    system.stop();
    probeSystem = null;
  });
});
