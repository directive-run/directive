import { createModule, createSystem, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";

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
    sources: sources ?? { feed: source({ attach: () => () => {} }) },
  });
}

export const one = createSystem({
  module: withSources({ s: source({ attach: () => () => {} }) }),
});
export const two = createSystem({
  modules: { b: withDefault("b"), c: withDefault("c", { t: source({ attach: () => () => {} }) }) },
});
