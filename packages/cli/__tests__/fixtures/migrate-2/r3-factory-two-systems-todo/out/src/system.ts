import { createSystem } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { a, b } from "./modules";

export function pick(useA: boolean) {
  // TODO(directive-2): added inspect() because inspect is used in src/debug.ts and could not be traced to one system; remove if this system never uses it
  if (useA) return createSystem({ module: a, inspect: inspect() });
  // TODO(directive-2): added inspect() because inspect is used in src/debug.ts and could not be traced to one system; remove if this system never uses it
  return createSystem({ module: b, inspect: inspect() });
}
