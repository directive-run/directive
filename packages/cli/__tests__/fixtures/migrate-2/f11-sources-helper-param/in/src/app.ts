import { createModule, createSystem, t } from "@directive-run/core";

function withSources(sources: Record<string, unknown>) {
  return createModule("a", {
    schema: { facts: { n: t.number() } },
    init: (f) => {
      f.n = 0;
    },
    sources,
  });
}

function withDefault(id: string, sources?: Record<string, unknown>) {
  return createModule(id, {
    schema: { facts: { n: t.number() } },
    init: (f) => {
      f.n = 0;
    },
    sources: sources ?? { feed: { attach: () => () => {} } },
  });
}

export const one = createSystem({
  module: withSources({ s: { attach: () => () => {} } }),
});
export const two = createSystem({
  modules: { b: withDefault("b"), c: withDefault("c", { t: { attach: () => () => {} } }) },
});
