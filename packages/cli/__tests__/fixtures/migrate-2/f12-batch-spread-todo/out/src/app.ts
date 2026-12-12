import { createModule, createSystem, t } from "@directive-run/core";

function build(resolver: () => Record<string, unknown>) {
  // TODO(directive-2): `...resolver()` in a resolver definition cannot be checked; if it holds an enabled `batch`, wrap it in batch() from "@directive-run/core/batch"
  const mod = createModule("m", {
    schema: { facts: { want: t.array<string>() }, requirements: { FETCH: {} } },
    init: (f) => {
      f.want = [];
    },
    resolvers: {
      fetch: { requirement: "FETCH", ...resolver() },
    },
  });

  return createSystem({ module: mod });
}

export const a = build(() => ({
  batch: { enabled: true, windowMs: 10 },
  resolveBatch: async () => {},
}));
