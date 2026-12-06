import { createModule, createSystem, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";
import { dynamic } from "@directive-run/core/dynamic";

const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
});

export const system = createSystem({ module: counter, dynamic: dynamic() });

system.resolvers.register("load", {
  requirement: "LOAD",
  batch: batch({ enabled: true, windowMs: 20 }),
  resolveBatch: async () => {},
});

system.resolvers.register("off", {
  requirement: "OFF",
  batch: { enabled: false },
  resolve: async () => {},
});
