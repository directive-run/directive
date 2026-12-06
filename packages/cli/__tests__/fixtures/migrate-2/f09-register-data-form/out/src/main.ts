import { createModule, createSystem, t } from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";
import { predicates } from "@directive-run/core/predicates";
const m = createModule("m", {
  schema: { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} },
  init: (facts) => {
    facts.count = 0;
  },
});
const s7 = createSystem({
  module: m,
  predicates: predicates(),
  dynamic: dynamic(),
});
s7.constraints.register("x", { when: { count: 1 }, require: { type: "X" } } as any);
