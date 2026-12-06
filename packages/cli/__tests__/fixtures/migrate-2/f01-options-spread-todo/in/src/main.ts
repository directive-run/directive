import { createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { defaults } from "./defaults";

export function makeSystem(extra: { history?: boolean }) {
  return createSystem({ module: counter, ...extra });
}
export const a = createSystem({ module: counter, ...defaults });
