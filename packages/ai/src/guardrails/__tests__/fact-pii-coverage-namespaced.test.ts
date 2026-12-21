/**
 * `guardrail.coverage` on a system built with `modules: {...}`.
 *
 * There `system.facts` holds one view per module, so its own keys are module
 * names. The coverage report walked those keys and asked whether each module
 * name carried the pii tag. No fact has that name, so the count was wrong and
 * the digest was of module names. The hooks see facts as `ns::key`, and the
 * report must count and digest those names, the same way a single-module
 * system reports its fact names.
 */

import { createModule, createSystem, t } from "@directive-run/core";
import { meta as metaFeature } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";
import { describe, expect, it, vi } from "vitest";
import { createFactPIIGuardrail } from "../fact-pii";

function taggedModule() {
  return createModule("m", {
    schema: {
      facts: {
        ssn: t.string().meta({ tags: ["pii"] }),
        card: t.string().meta({ tags: ["pii"] }),
        plain: t.string(),
      },
    },
    init: (facts) => {
      facts.ssn = "";
      facts.card = "";
      facts.plain = "";
    },
  });
}

function untaggedModule() {
  return createModule("n", {
    schema: { facts: { note: t.string() } },
    init: (facts) => {
      facts.note = "";
    },
  });
}

/** The guardrail's documented digest: djb2 over sorted names, each delimited. */
function digestOf(names: string[]): string {
  let hash = 5381;
  for (const name of [...names].sort()) {
    for (let i = 0; i < name.length; i++) {
      hash = ((hash << 5) + hash + name.charCodeAt(i)) >>> 0;
    }
    hash = ((hash << 5) + hash + 0x1f) >>> 0;
  }

  return hash.toString(16);
}

type Coverage = {
  screenedCount: number;
  screenedDigest: string;
  reason: string;
};

function startReport(options: Record<string, unknown>): Coverage {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const seen: Coverage[] = [];
  const system = createSystem({
    meta: metaFeature(),
    observe: observe(),
    plugins: [createFactPIIGuardrail({ mode: "redact" })],
    ...options,
  } as never) as unknown as {
    observe(fn: (event: { type: string }) => void): void;
    start(): void;
    destroy(): void;
  };
  system.observe((event) => {
    if (event.type === "guardrail.coverage") {
      seen.push(event as unknown as Coverage);
    }
  });
  system.start();
  system.destroy();
  warn.mockRestore();

  return seen[0]!;
}

describe("coverage on a namespaced system", () => {
  it("the digest helper matches a single-module system's report", () => {
    const single = startReport({ module: taggedModule() });

    expect(single.reason).toBe("start");
    expect(single.screenedCount).toBe(2);
    expect(single.screenedDigest).toBe(digestOf(["ssn", "card"]));
  });

  it("counts and digests ns::key fact names, not module names", () => {
    const report = startReport({
      modules: { m: taggedModule(), n: untaggedModule() },
    });

    expect(report.reason).toBe("start");
    expect(report.screenedCount).toBe(2);
    expect(report.screenedDigest).toBe(digestOf(["m::ssn", "m::card"]));
    expect(report.screenedDigest).not.toBe(digestOf(["m", "n"]));
  });
});
