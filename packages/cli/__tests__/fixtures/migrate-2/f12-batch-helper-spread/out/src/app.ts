import { createModule, createSystem, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";

function build(resolver: Record<string, unknown>, batched = false) {
  const mod = createModule("m", {
    schema: { facts: { want: t.array<string>() }, requirements: { FETCH: {} } },
    init: (f) => {
      f.want = [];
    },
    resolvers: {
      fetch: {
        requirement: "FETCH",
        ...(batched ? { batch: batch({ enabled: true, windowMs: 0 }) } : {}),
        ...resolver,
      },
    },
  });

  return createSystem({ module: mod });
}

export const a = build({
  batch: batch({ enabled: true, windowMs: 10 }),
  resolveBatch: async () => {},
});
export const b = build({ resolve: async () => {} }, true);
