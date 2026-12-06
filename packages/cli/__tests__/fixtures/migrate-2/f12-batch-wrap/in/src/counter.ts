import { createModule, t } from "@directive-run/core";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  resolvers: {
    load: {
      requirement: "LOAD",
      batch: { enabled: true, windowMs: 50 },
      resolveBatch: async (reqs, ctx) => {},
    },
  },
});
