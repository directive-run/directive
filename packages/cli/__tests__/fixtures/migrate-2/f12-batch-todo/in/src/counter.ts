import { createModule, t } from "@directive-run/core";
import { batchConfig } from "./config";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  resolvers: {
    load: { requirement: "LOAD", batch: batchConfig, resolve: async () => {} },
  },
});
