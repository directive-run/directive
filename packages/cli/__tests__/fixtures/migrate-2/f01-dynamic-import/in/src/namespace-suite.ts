import { it } from "vitest";

const core = await import("@directive-run/core");

it("builds a system", () => {
  const counter = core.createModule("counter", {
    schema: { facts: { count: core.t.number() } },
  });
  core.createSystem({ module: counter, history: true });
});
