import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const a = createSystem({ module: counter, trace: true });
export const b = createSystem({ module: counter, trace: { maxRuns: 10 } });
