import { createModule, t } from "@directive-run/core";

export const alarm = createModule("alarm", {
  schema: { facts: { temp: t.number() } },
  constraints: {
    cool: { when: { temp: { $gt: 90 } }, require: { type: "COOL" } },
  },
});
