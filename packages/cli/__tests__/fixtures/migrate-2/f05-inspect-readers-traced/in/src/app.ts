import { createModule, createSystem, t } from "@directive-run/core";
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

const a = createSystem({ module: counter });
const b = createSystem({ module: counter });
const c = createSystem({ module: counter });
const d = createSystem({ module: counter });
const e = createSystem({ module: counter });
const f = createSystem({ module: counter });
const g = createSystem({ module: counter });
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
