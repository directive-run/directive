import { createModule, t } from "@directive-run/core";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  constraints: {
    cap: { when: { count: { $gt: 10 } }, require: { type: "RESET" } },
  },
});
