import { createModule, createSystem, t } from "@directive-run/core";

const form = createModule("form", {
  schema: { facts: { age: t.number() } },
  constraints: {
    a: { when: (facts) => facts.age > 1, require: { type: "A" } },
    b: { when(facts) { return facts.age > 2; }, require: { type: "B" } },
  },
  events: { inc: (facts) => { facts.age += 1; } },
  derive: { adult: { compute: (facts) => facts.age >= 18 } },
});

export const system = createSystem({ module: form });
