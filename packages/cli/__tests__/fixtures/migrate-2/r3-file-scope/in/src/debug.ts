import { createSystem } from "@directive-run/core";
import { counter } from "./counter";

export function dump(system: any) {
  return system.inspect();
}

export const debugSystem = createSystem({ module: counter });
