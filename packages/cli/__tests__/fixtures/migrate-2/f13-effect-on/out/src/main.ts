import { createModule, createSystem, t } from "@directive-run/core";
import { predicates } from "@directive-run/core/predicates";

const alarm = createModule("alarm", {
  schema: { facts: { temp: t.number() } },
  effects: {
    warn: { on: { temp: { $gt: 90 } }, run: () => console.warn("hot") },
  },
});

export const system = createSystem({
  module: alarm,
  predicates: predicates(),
});
