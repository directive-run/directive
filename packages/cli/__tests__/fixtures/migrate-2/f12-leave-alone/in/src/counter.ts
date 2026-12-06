import { createModule, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  resolvers: {
    off: { requirement: "OFF", batch: { enabled: false }, resolve: async () => {} },
    done: { requirement: "DONE", batch: batch({ windowMs: 10 }), resolve: async () => {} },
    none: { requirement: "NONE", resolve: async () => {} },
  },
});
