import { createModule, t } from "@directive-run/core";
import { batchConfig } from "./config";

// TODO(directive-2): resolver `load`'s `batch` is not an object literal; wrap it in batch() from "@directive-run/core/batch" when batching is enabled
export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  resolvers: {
    load: { requirement: "LOAD", batch: batchConfig, resolve: async () => {} },
  },
});
