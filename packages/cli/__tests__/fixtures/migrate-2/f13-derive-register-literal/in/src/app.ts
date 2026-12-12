import { createModule, createSystem, t } from "@directive-run/core";

const counter = createModule("c", {
  schema: { facts: { n: t.number() }, derivations: {} },
  init: (f) => {
    f.n = 1;
  },
});

export const system = createSystem({ module: counter });
// A cast container, and a non-function literal compute (1.35 sends both
// down the data path).
(system.derive as any).register("tpl", { compute: { $template: "v${n}" } });
system.derive.register("bad", { compute: null } as never);
