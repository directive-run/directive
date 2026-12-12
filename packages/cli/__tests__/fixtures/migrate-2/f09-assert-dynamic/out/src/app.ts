import { createModule, createSystem, t } from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";
import { assertDynamic, assertNotDynamic } from "@directive-run/core/testing";

const counter = createModule("c", {
  schema: { facts: { n: t.number() }, derivations: { d: t.number() } },
  init: (f) => {
    f.n = 1;
  },
  derive: { d: (f) => f.n * 2 },
});

export function check() {
  const system = createSystem({ module: counter, dynamic: dynamic() });
  assertNotDynamic(system, "derivation", "d");
  const other = createSystem({ module: counter, dynamic: dynamic() });
  assertDynamic(other, "derivation", "e");
}
