import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({
  module: counter,
});

export function debug() {
  console.log(system.inspect());
  system.observe((e) => console.log(e));
  console.log(system.meta.facts);
  return system.getDistributableSnapshot();
}
