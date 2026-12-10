import { describe, expect, it, vi } from "vitest";

// Production build: mock the dev flag before Directive loads.
vi.mock("#is-development", () => ({ default: false }));

const { createModule, createSystem, t } = await import("@directive-run/core");
const { createTestSystem } = await import("@directive-run/core/testing");

const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  init: (facts) => {
    facts.count = 0;
  },
});

describe("production", () => {
  it("keeps history", () => {
    const system = createSystem({ module: counter, history: true });
    system.start();
    expect(system.history).not.toBeNull();
  });

  it("traces a test system", () => {
    const system = createTestSystem({ module: counter, trace: { maxRuns: 5 } });
    expect(system.inspect()).toBeDefined();
  });
});
