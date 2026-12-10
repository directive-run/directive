import { createModule, createSystem, t } from "@directive-run/core";
import { trace } from "@directive-run/core/trace";

const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
});

export const system = createSystem({ module: counter, trace: trace() });

console.log(system.inspect());
