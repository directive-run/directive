import { createModule, t } from "@directive-run/core";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  effects: {
    warn: { on: { count: { $gt: 90 } }, run: () => console.warn("high") },
  },
  hooks: {
    onInit: (system) => {
      system.constraints.register("cap", {
        when: (facts) => facts.count > 10,
        require: { type: "RESET" },
      });
    },
  },
});
