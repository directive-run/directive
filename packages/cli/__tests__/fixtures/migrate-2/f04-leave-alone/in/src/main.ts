import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { trace } from "@directive-run/core/trace";

export const a = createSystem({ module: counter, trace: false });
export const b = createSystem({ module: counter, trace: trace({ maxRuns: 5 }) });
console.trace("not a system");
