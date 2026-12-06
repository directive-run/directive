import { createModule, t } from "@directive-run/core";

export const alarm = createModule("alarm", {
  schema: { facts: { temp: t.number() } },
  constraints: {
    // TODO(directive-2): constraint data `when` also reaches code the codemod cannot trace (in src/main.ts); add `predicates: predicates()` from "@directive-run/core/predicates" to every system built from it
    cool: { when: { temp: { $gt: 90 } }, require: { type: "COOL" } },
  },
});
