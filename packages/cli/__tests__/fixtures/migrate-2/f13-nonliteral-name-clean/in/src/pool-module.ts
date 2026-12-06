import { createModule, t } from "@directive-run/core";

export interface PoolConfig {
  name: string;
  size: number;
}

// From a real app: the module name is a property read, the definition is a literal.
export function createPoolModule(config: PoolConfig) {
  return createModule(config.name, {
    schema: { facts: { open: t.number() } },
    init: (facts) => {
      facts.open = 0;
    },
    constraints: {
      full: { when: (facts) => facts.open >= config.size, require: { type: "WAIT" } },
    },
    resolvers: { wait: { requirement: "WAIT", resolve: async () => {} } },
  });
}

export function recordFormModule(name: string) {
  return createModule(name, { schema: { facts: { dirty: t.boolean() } } });
}
