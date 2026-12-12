/**
 * The orchestrators build their own systems, so a caller cannot pass `meta()`
 * to them. The PII guardrail finds pii facts through the meta part and throws
 * E_FEATURE_MISSING at bind when the system has none, then screens every fact
 * because it cannot read tags. Given to an orchestrator's `plugins`, that was a
 * logged plugin error on every construction, advice the caller could not
 * follow, and every fact screened as unknown.
 *
 * The guardrail declares that it needs meta(), and each orchestrator installs
 * the parts its plugins declare. Nothing else is installed.
 */

import { hasFeature, t } from "@directive-run/core";
import { describe, expect, it, vi } from "vitest";
import { createAgentOrchestrator } from "../../agent-orchestrator.js";
import { createMultiAgentOrchestrator } from "../../multi-agent-orchestrator.js";
import type { AgentRunner, RunResult } from "../../types.js";
import { createFactPIIGuardrail } from "../fact-pii";

const SSN = "123-45-6789";

type PiiFacts = { ssn: string; note: string };

const ticks = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

function runnerSaying(output: string): AgentRunner {
  return vi.fn(
    async (): Promise<RunResult> => ({
      output,
      messages: [{ role: "assistant", content: output }],
      toolCalls: [],
      totalTokens: 10,
      tokenUsage: { inputTokens: 5, outputTokens: 5 },
    }),
  ) as unknown as AgentRunner;
}

function spyConsole() {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  return {
    pluginErrors: () =>
      error.mock.calls.filter((call) =>
        String(call[0]).includes("Plugin error"),
      ),
    unanswerable: () =>
      warn.mock.calls.filter((call) =>
        String(call[0]).includes("could not determine whether a fact"),
      ),
    restore() {
      error.mockRestore();
      warn.mockRestore();
    },
  };
}

describe("an orchestrator given the PII guardrail", () => {
  it("single agent: installs meta(), logs no plugin error, redacts by tag only", async () => {
    const logs = spyConsole();
    const onBlocked = vi.fn();
    const orchestrator = createAgentOrchestrator<PiiFacts>({
      runner: runnerSaying("ok"),
      // The option's declared type predates chainable types; the runtime takes them.
      factsSchema: {
        ssn: t.string().meta({ tags: ["pii"] }),
        note: t.string(),
      } as never,
      init: (facts) => {
        facts.ssn = "";
        facts.note = "";
      },
      plugins: [createFactPIIGuardrail({ mode: "redact", onBlocked })],
    });
    await ticks();
    const facts = orchestrator.system.facts as unknown as Record<
      string,
      unknown
    >;

    try {
      expect(logs.pluginErrors()).toEqual([]);
      expect(hasFeature(orchestrator.system, "meta")).toBe(true);

      facts.ssn = SSN;
      expect(facts.ssn).not.toContain(SSN);
      expect(onBlocked).toHaveBeenCalledWith(
        "ssn",
        expect.anything(),
        "redact",
      );

      // Untagged: not screened, and not screened "as unknown" either.
      facts.note = SSN;
      expect(facts.note).toBe(SSN);
      expect(logs.unanswerable()).toEqual([]);
    } finally {
      orchestrator.destroy();
      logs.restore();
    }
  });

  it("multi-agent: installs meta(), logs no plugin error, leaves untagged facts alone", async () => {
    const logs = spyConsole();
    const onBlocked = vi.fn();
    const orchestrator = createMultiAgentOrchestrator({
      runner: runnerSaying(`the number is ${SSN}`),
      agents: { a: { agent: { name: "a", instructions: "x" } } },
      plugins: [createFactPIIGuardrail({ mode: "redact", onBlocked })],
    });
    await ticks();

    try {
      expect(logs.pluginErrors()).toEqual([]);
      expect(hasFeature(orchestrator.system, "meta")).toBe(true);

      // The run writes the SSN-bearing output into untagged bridge facts.
      await orchestrator.runAgent("a", "go");
      const factsA = (
        orchestrator.system.facts as unknown as Record<string, object>
      ).a!;
      const stored = Object.keys(factsA).map((key) =>
        JSON.stringify((factsA as Record<string, unknown>)[key]),
      );
      expect(stored.join("\n")).toContain(SSN);
      expect(onBlocked).not.toHaveBeenCalled();
      expect(logs.unanswerable()).toEqual([]);
    } finally {
      orchestrator.destroy();
      logs.restore();
    }
  });

  it("installs no meta part when no plugin asks for one", () => {
    const single = createAgentOrchestrator({ runner: runnerSaying("ok") });
    const multi = createMultiAgentOrchestrator({
      runner: runnerSaying("ok"),
      agents: { a: { agent: { name: "a", instructions: "x" } } },
    });

    expect(hasFeature(single.system, "meta")).toBe(false);
    expect(hasFeature(multi.system, "meta")).toBe(false);
    single.destroy();
    multi.destroy();
  });
});
