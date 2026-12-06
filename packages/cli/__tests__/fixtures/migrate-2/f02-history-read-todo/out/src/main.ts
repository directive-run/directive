import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter });

export function canUndo() {
  // TODO(directive-2): `history` is not configured on this system: in 2.0 reading it throws (1.35 gave null); add `history: history()` to createSystem or probe with hasFeature(system, history)
  if (system.history === null) return false;
  return true;
}
