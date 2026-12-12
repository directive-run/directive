import { createModule, createSystem, t } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import {
  ConstraintStatusController,
  createConstraintStatus,
  createInspect,
  InspectController,
} from "@directive-run/lit";
import { useConstraintStatus, useInspect } from "@directive-run/react";
import { createInspectStore } from "@directive-run/svelte";

const counter = createModule("c", {
  schema: { facts: { n: t.number() } },
  init: (f) => {
    f.n = 0;
  },
});

const a = createSystem({ module: counter, inspect: inspect() });
const b = createSystem({ module: counter, inspect: inspect() });
const c = createSystem({ module: counter, inspect: inspect() });
const d = createSystem({ module: counter, inspect: inspect() });
const e = createSystem({ module: counter, inspect: inspect() });
const f = createSystem({ module: counter, inspect: inspect() });
const g = createSystem({ module: counter, inspect: inspect() });
const plain = createSystem({ module: counter });

export function wire(host: any) {
  useInspect(a);
  useConstraintStatus(b, "c");
  createInspectStore(c);
  new InspectController(host, d);
  new ConstraintStatusController(host, e);
  createInspect(host, f, { throttleMs: 50 });
  createConstraintStatus(host, g);
  return plain;
}
