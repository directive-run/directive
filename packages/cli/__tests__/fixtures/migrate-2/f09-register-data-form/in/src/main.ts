import { createModule, createSystem, t } from "@directive-run/core";
const m = createModule("m", {
  schema: { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} },
  init: (facts) => {
    facts.count = 0;
  },
});
const s7 = createSystem({ module: m });
s7.constraints.register("x", { when: { count: 1 }, require: { type: "X" } } as any);
