import { createModule, createSystem } from "@directive-run/core";
import { distributable } from "@directive-run/core/distributable";
import { inspect } from "@directive-run/core/inspect";
import { meta } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";
import { counter } from "./counter";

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
