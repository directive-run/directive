import { createModule, createSystem } from "@directive-run/core";
import { trace } from "@directive-run/core/trace";
import { counter } from "./counter";

export const a = createSystem({ module: counter, trace: trace() });
export const b = createSystem({ module: counter, trace: trace({ maxRuns: 10 }) });
