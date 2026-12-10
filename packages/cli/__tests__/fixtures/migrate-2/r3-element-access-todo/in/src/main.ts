import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter });

export function read(key: string) {
  return (system as any)[key];
}
