import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { inspect } from "@directive-run/core/inspect";

export function makeSystem() {
  // TODO(directive-2): added inspect() because inspect is used in src/debug.ts and could not be traced to one system; remove if this system never uses it
  return createSystem({ module: counter, inspect: inspect() });
}

// TODO(directive-2): added inspect() because inspect is used in src/debug.ts and could not be traced to one system; remove if this system never uses it
export const testSystem = createSystem({
  module: counter,
  inspect: inspect(),
});
