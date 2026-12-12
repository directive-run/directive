import { createModule, createSystem, t } from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";

const counter = createModule("c", {
  schema: { facts: { n: t.number() }, derivations: {} },
  init: (f) => {
    f.n = 1;
  },
});

// TODO(directive-2): added dynamic() because derive.register is used in src/app.ts and could not be traced to one system; remove if this system never uses it
export const system = createSystem({ module: counter, dynamic: dynamic() });

// The system arrives untyped: the same TODO as the uncast form.
// TODO(directive-2): the system passed in as `sys` uses derive.register; every createSystem whose system reaches here needs `dynamic: dynamic()` from "@directive-run/core/dynamic"
export function addAnswer(sys: any) {
  (sys.derive as any).register("answer", { compute: () => 42 });
}
