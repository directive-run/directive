import { createModule, createSystem, t } from "@directive-run/core";
import { assertDynamic, assertNotDynamic } from "@directive-run/core/testing";

const counter = createModule("c", {
  schema: { facts: { n: t.number() }, derivations: { d: t.number() } },
  init: (f) => {
    f.n = 1;
  },
  derive: { d: (f) => f.n * 2 },
});

export function check() {
  const system = createSystem({ module: counter });
  assertNotDynamic(system, "derivation", "d");
  const other = createSystem({ module: counter });
  assertDynamic(other, "derivation", "e");
}
