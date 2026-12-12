import { createModule, createSystem, t } from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";
import { predicates } from "@directive-run/core/predicates";

const counter = createModule("c", {
  schema: { facts: { n: t.number() }, derivations: {} },
  init: (f) => {
    f.n = 1;
  },
});

export const system = createSystem({
  module: counter,
  predicates: predicates(),
  dynamic: dynamic(),
});
// A cast container, and a non-function literal compute (1.35 sends both
// down the data path).
(system.derive as any).register("tpl", { compute: { $template: "v${n}" } });
system.derive.register("bad", { compute: null } as never);
