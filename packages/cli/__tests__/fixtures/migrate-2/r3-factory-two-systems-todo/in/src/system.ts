import { createSystem } from "@directive-run/core";
import { a, b } from "./modules";

export function pick(useA: boolean) {
  if (useA) return createSystem({ module: a });
  return createSystem({ module: b });
}
