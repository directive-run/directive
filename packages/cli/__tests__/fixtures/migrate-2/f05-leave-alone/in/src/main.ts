import { inspect } from "node:util";
import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter });

export function show(value: unknown, mod: { meta: { label: string } }) {
  const io = new IntersectionObserver(() => {});
  io.observe(document.body);
  return inspect(value) + mod.meta.label;
}
