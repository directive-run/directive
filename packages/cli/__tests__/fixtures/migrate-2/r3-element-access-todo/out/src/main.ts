import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter });

export function read(key: string) {
  // TODO(directive-2): dynamic member access on a system; if it reads inspect, observe, meta, history, trace, the dynamic members or distributable, add that feature to createSystem
  return (system as any)[key];
}
