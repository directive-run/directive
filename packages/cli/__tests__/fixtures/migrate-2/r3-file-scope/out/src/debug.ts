import { createSystem } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { counter } from "./counter";

// TODO(directive-2): the system passed in as `system` uses inspect; every createSystem whose system reaches here needs `inspect: inspect()` from "@directive-run/core/inspect"
export function dump(system: any) {
  return system.inspect();
}

// TODO(directive-2): added inspect() because inspect is used in src/debug.ts and could not be traced to one system; remove if this system never uses it
export const debugSystem = createSystem({
  module: counter,
  inspect: inspect(),
});
