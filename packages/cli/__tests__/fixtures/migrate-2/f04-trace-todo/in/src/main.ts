import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export function make(traceOpts: { maxRuns: number }) {
  const system = createSystem({ module: counter, trace: traceOpts });
  return system;
}

export const plain = createSystem({ module: counter });
export const runs = plain.trace;
