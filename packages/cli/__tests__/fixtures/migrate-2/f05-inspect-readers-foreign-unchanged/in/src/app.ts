import { createModule, createSystem, t } from "@directive-run/core";
import { InspectController, useConstraintStatus } from "./local";

const counter = createModule("c", {
  schema: { facts: { n: t.number() } },
  init: (f) => {
    f.n = 0;
  },
});

// Same names, not from a Directive package: nothing to add.
const system = createSystem({ module: counter });
useConstraintStatus(system);
new InspectController({}, system);
