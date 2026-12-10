import type { System } from "@directive-run/core";

// TODO(directive-2): the system passed in as `system` uses inspect, constraints.unregister, resolvers.unregister, effects.unregister; every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect", `dynamic: dynamic()` from "@directive-run/core/dynamic"
export function rollback(system: System, entries: string[]) {
  for (const entry of entries) {
    const [type, id] = entry.split("::");
    switch (type) {
      case "constraint":
        system.constraints.unregister(id!);
        break;
      case "resolver":
        system.resolvers.unregister(id!);
        break;
      case "effect":
        system.effects.unregister(id!);
        break;
    }
  }
  return system.inspect();
}

// TODO(directive-2): the system passed in as `system` uses inspect; every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect"
export const snapshot = ({ system }: { system: System }) => () => system.inspect();

// TODO(directive-2): the system passed in as `toolCtx.system` uses inspect, constraints.listDynamic, resolvers.listDynamic; every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect", `dynamic: dynamic()` from "@directive-run/core/dynamic"
export function listDynamic(toolCtx: { system: System }) {
  const inspection = toolCtx.system.inspect();
  return {
    inspection,
    constraints: toolCtx.system.constraints.listDynamic(),
    resolvers: toolCtx.system.resolvers.listDynamic(),
  };
}

// TODO(directive-2): the system passed in as `system` uses inspect, constraints.unregister; every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect", `dynamic: dynamic()` from "@directive-run/core/dynamic"
export function createPipeline(pipelineOpts: { system: System }) {
  const { system } = pipelineOpts;
  return () => {
    system.constraints.unregister("a");
    return system.inspect();
  };
}

// Not a parameter: each use is still marked where it is.
declare const appSystem: System;
// TODO(directive-2): inspect needs inspect() on the system it runs on; add `inspect: inspect()` from "@directive-run/core/inspect" to that createSystem
appSystem.inspect();
