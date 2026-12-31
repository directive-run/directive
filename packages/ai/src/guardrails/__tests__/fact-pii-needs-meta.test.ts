/**
 * The guardrail finds pii-tagged facts through the system's meta part. A 2.0
 * system built without `meta()` has no such part, and reading `system.meta`
 * there throws. Every hook of the guardrail used to throw on that read, the
 * engine logs and swallows a plugin hook's error, and the write went through
 * unredacted: the guardrail failed open.
 *
 * It must fail closed instead. At bind (`onInit`, the first point it holds the
 * system) it throws E_FEATURE_MISSING naming meta(), as `attachSourcesToOtel`
 * does for observe(). The engine reports a plugin's `onInit` error rather than
 * rethrowing it, so the guardrail also keeps screening: a key whose tags it
 * cannot read is screened, which is the documented answer to "could not tell".
 *
 * There is no tag-free mode to keep: `includeKeys` screens keys in addition to
 * the tagged set, so it still needs meta() and still fails closed.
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

/** Builds and starts a system, returning the plugin errors the engine logged. */
async function build(options: Record<string, unknown>) {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const system = createSystem({ module: taggedModule(), ...options } as never);
  (system as { start(): void }).start();
  await ticks();
  const pluginErrors = error.mock.calls
    .filter((call) => String(call[0]).includes("Plugin error"))
    .map((call) => call[1] as { plugin: string; hook: string; error: unknown });

  return {
    system: system as unknown as {
      facts: Record<string, unknown>;
      destroy(): void;
    },
    pluginErrors,
    restore() {
      error.mockRestore();
      warn.mockRestore();
    },
  };
}

describe("a fact PII guardrail on a system built without meta()", () => {
  it("throws E_FEATURE_MISSING naming meta() at bind, and still redacts a tagged fact", async () => {
    const onBlocked = vi.fn();
    const { system, pluginErrors, restore } = await build({
      plugins: [createFactPIIGuardrail({ mode: "redact", onBlocked })],
    });

    try {
      // Thrown once, from onInit: at bind, not at the first redaction.
      expect(pluginErrors).toHaveLength(1);
      expect(pluginErrors[0]).toMatchObject({
        plugin: "fact-pii-guardrail",
        hook: "onInit",
        error: {
          code: "E_FEATURE_MISSING",
          feature: "meta",
          by: "createFactPIIGuardrail",
        },
      });
      const message = (pluginErrors[0]!.error as Error).message;
      expect(message).toContain("meta()");
      expect(message).toContain("@directive-run/core/meta");
      expect(message).toContain("createSystem");

      // Fail open was: no redaction, no report, the raw SSN in the store.
      system.facts.ssn = SSN;
      expect(system.facts.ssn).not.toContain(SSN);
      expect(onBlocked).toHaveBeenCalledWith(
        "ssn",
        expect.anything(),
        "redact",
      );
    } finally {
      system.destroy();
      restore();
    }
  });

  it("fails closed with includeKeys too, which adds to the tagged set rather than replacing it", async () => {
    const { system, pluginErrors, restore } = await build({
      plugins: [
        createFactPIIGuardrail({ mode: "redact", includeKeys: ["plain"] }),
      ],
    });

    try {
      expect(pluginErrors).toMatchObject([
        {
          hook: "onInit",
          error: { code: "E_FEATURE_MISSING", feature: "meta" },
        },
      ]);
      system.facts.plain = `ssn ${SSN}`;
      expect(system.facts.plain).not.toContain(SSN);
      system.facts.ssn = SSN;
      expect(system.facts.ssn).not.toContain(SSN);
    } finally {
      system.destroy();
      restore();
    }
  });

  it("redacts a tagged fact that arrived before start, through the start sweep", async () => {
    const { system, restore } = await build({
      initialFacts: { ssn: SSN },
      plugins: [createFactPIIGuardrail({ mode: "redact" })],
    });

    try {
      expect(system.facts.ssn).not.toContain(SSN);
    } finally {
      system.destroy();
      restore();
    }
  });

  it("reports nothing and screens only tagged facts on a system built with meta()", async () => {
    const { system, pluginErrors, restore } = await build({
      meta: metaFeature(),
      plugins: [createFactPIIGuardrail({ mode: "redact" })],
    });

    try {
      expect(pluginErrors).toEqual([]);
      system.facts.ssn = SSN;
      expect(system.facts.ssn).not.toContain(SSN);
      system.facts.plain = SSN;
      expect(system.facts.plain).toBe(SSN);
    } finally {
      system.destroy();
      restore();
    }
  });
});
