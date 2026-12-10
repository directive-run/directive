import { createModule, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  resolvers: {
    load: {
      requirement: "LOAD",
      batch: batch({ enabled: true, windowMs: 50 }),
      resolveBatch: async (reqs, ctx) => {},
    },
  },
});
