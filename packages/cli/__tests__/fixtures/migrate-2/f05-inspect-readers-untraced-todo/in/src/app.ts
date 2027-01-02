import { createModule, createSystem, t } from "@directive-run/core";
import { InspectController } from "@directive-run/lit";
import { useConstraintStatus } from "@directive-run/vue";

const counter = createModule("c", {
  schema: { facts: { n: t.number() } },
  init: (f) => {
    f.n = 0;
  },
});

export const system = createSystem({ module: counter });

export function attach(host: any, sys: any) {
  useConstraintStatus(sys);
  return new InspectController(host, sys);
}
