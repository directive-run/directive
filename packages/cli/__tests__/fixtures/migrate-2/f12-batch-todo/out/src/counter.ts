import { createModule, t } from "@directive-run/core";
import { batchConfig } from "./config";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  resolvers: {
    // TODO(directive-2): resolver `batch` is not an object literal; wrap it in batch() from "@directive-run/core/batch" when batching is enabled
    load: { requirement: "LOAD", batch: batchConfig, resolve: async () => {} },
  },
});
