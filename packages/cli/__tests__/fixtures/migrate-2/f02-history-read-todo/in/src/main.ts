import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter });

export function canUndo() {
  if (system.history === null) return false;
  return true;
}
