import type { System } from "@directive-run/core";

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

export const snapshot = ({ system }: { system: System }) => () => system.inspect();

export function listDynamic(toolCtx: { system: System }) {
  const inspection = toolCtx.system.inspect();
  return {
    inspection,
    constraints: toolCtx.system.constraints.listDynamic(),
    resolvers: toolCtx.system.resolvers.listDynamic(),
  };
}

export function createPipeline(pipelineOpts: { system: System }) {
  const { system } = pipelineOpts;
  return () => {
    system.constraints.unregister("a");
    return system.inspect();
  };
}

// Not a parameter: each use is still marked where it is.
declare const appSystem: System;
appSystem.inspect();
