import { createModule, createSystem, t } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { InspectController } from "@directive-run/lit";
import { useConstraintStatus } from "@directive-run/vue";

const counter = createModule("c", {
  schema: { facts: { n: t.number() } },
  init: (f) => {
    f.n = 0;
  },
});

// TODO(directive-2): added inspect() because useConstraintStatus() is used in src/app.ts (and 1 more) and could not be traced to one system; remove if this system never uses it
export const system = createSystem({ module: counter, inspect: inspect() });

// TODO(directive-2): the system passed in as `sys` uses useConstraintStatus(), new InspectController(); every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect"
export function attach(host: any, sys: any) {
  useConstraintStatus(sys);
  return new InspectController(host, sys);
}
