import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { inspect } from "@directive-run/core/inspect";
import { observe } from "@directive-run/core/observe";
import { meta } from "@directive-run/core/meta";
import { distributable } from "@directive-run/core/distributable";

export const system = createSystem({
  module: counter,
  inspect: inspect(),
  observe: observe(),
  meta: meta(),
  distributable: distributable(),
});

export function debug() {
  console.log(system.inspect());
  system.observe((e) => console.log(e));
  console.log(system.meta.facts);
  return system.getDistributableSnapshot();
}
