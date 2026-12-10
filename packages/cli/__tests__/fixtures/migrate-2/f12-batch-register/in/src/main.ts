import { createModule, createSystem, t } from "@directive-run/core";

const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
});

export const system = createSystem({ module: counter });

system.resolvers.register("load", {
  requirement: "LOAD",
  batch: { enabled: true, windowMs: 20 },
  resolveBatch: async () => {},
});

system.resolvers.register("off", {
  requirement: "OFF",
  batch: { enabled: false },
  resolve: async () => {},
});
