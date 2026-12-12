import { createModule, createSystem, t } from "@directive-run/core";

const counter = createModule("c", {
  schema: { facts: { n: t.number() }, derivations: {} },
  init: (f) => {
    f.n = 1;
  },
});

export const system = createSystem({ module: counter });

// The system arrives untyped: the same TODO as the uncast form.
export function addAnswer(sys: any) {
  (sys.derive as any).register("answer", { compute: () => 42 });
}
