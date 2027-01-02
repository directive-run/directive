/**
 * A system built with `modules: {...}` (namespaced) has no `system.facts.$store`
 * once `createSystem` returns: `system.facts` holds one view per module, and the
 * hooks see keys as `ns::key`. The redact write tested for `system.facts.$store`
 * and skipped when it was missing, so on every namespaced system the guardrail
 * reported "redact" and left the raw value in the store, with no warning. The
 * multi-agent orchestrator builds this kind of system.
 *
 * Checked here with and without meta(), after the start sweep, a single write
 * and a batch.
 */

import { createModule, createSystem, t } from "@directive-run/core";
import { meta as metaFeature } from "@directive-run/core/meta";
import { describe, expect, it, vi } from "vitest";
import { createFactPIIGuardrail } from "../fact-pii";

function taggedModule() {
  return createModule("m", {
    schema: {
      facts: {
        ssn: t.string().meta({ tags: ["pii"] }),
        plain: t.string(),
      },
    },
    init: (facts) => {
      facts.ssn = "";
      facts.plain = "";
    },
  });
}

const SSN = "123-45-6789";

const ticks = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

type NsSystem = {
  facts: { m: { ssn: string; plain: string } };
  batch(fn: () => void): void;
  start(): void;
  destroy(): void;
};

async function build(options: Record<string, unknown>) {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const onBlocked = vi.fn();
  const system = createSystem({
    modules: { m: taggedModule() },
    plugins: [createFactPIIGuardrail({ mode: "redact", onBlocked })],
    ...options,
  } as never) as unknown as NsSystem;
  system.start();
  await ticks();

  return {
    system,
    onBlocked,
    writeFailures: () =>
      warn.mock.calls.filter((call) =>
        String(call[0]).includes("guardrail redact write failed"),
      ),
    pluginErrors: () =>
      error.mock.calls.filter((call) =>
        String(call[0]).includes("Plugin error"),
      ),
    restore() {
      error.mockRestore();
      warn.mockRestore();
    },
  };
}

describe.each([
  ["with meta()", { meta: metaFeature() }],
  ["without meta()", {}],
])("a fact PII guardrail on a namespaced system %s", (_label, extra) => {
  it("redacts a tagged fact swept at start", async () => {
    const run = await build({ ...extra, initialFacts: { m: { ssn: SSN } } });
    try {
      expect(run.system.facts.m.ssn).not.toContain(SSN);
      expect(run.onBlocked).toHaveBeenCalledWith(
        "m::ssn",
        expect.anything(),
        "redact",
      );
      expect(run.writeFailures()).toEqual([]);
    } finally {
      run.system.destroy();
      run.restore();
    }
  });

  it("redacts a single write", async () => {
    const run = await build(extra);
    try {
      run.system.facts.m.ssn = `again ${SSN}`;
      expect(run.system.facts.m.ssn).not.toContain(SSN);
      expect(run.system.facts.m.ssn.startsWith("again ")).toBe(true);
      expect(run.writeFailures()).toEqual([]);
    } finally {
      run.system.destroy();
      run.restore();
    }
  });

  it("redacts a write inside a batch", async () => {
    const run = await build(extra);
    try {
      run.system.batch(() => {
        run.system.facts.m.ssn = `batch ${SSN}`;
      });
      expect(run.system.facts.m.ssn).not.toContain(SSN);
      expect(run.writeFailures()).toEqual([]);
    } finally {
      run.system.destroy();
      run.restore();
    }
  });
});

describe("a fact PII guardrail on a namespaced system with meta()", () => {
  it("leaves an untagged fact alone and logs no plugin error", async () => {
    const run = await build({ meta: metaFeature() });
    try {
      run.system.facts.m.plain = SSN;
      expect(run.system.facts.m.plain).toBe(SSN);
      expect(run.pluginErrors()).toEqual([]);
    } finally {
      run.system.destroy();
      run.restore();
    }
  });
});
