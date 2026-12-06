import { createModule, createSystem, t } from "@directive-run/core";

const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
});

export const system = createSystem({ module: counter, trace: true });

console.log(system.inspect());
