import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export function make(traceOpts: { maxRuns: number }) {
  // TODO(directive-2): `trace: traceOpts` is not a literal; 2.0 takes trace() from "@directive-run/core/trace" (e.g. `cond ? trace() : undefined`)
  const system = createSystem({ module: counter, trace: traceOpts });
  return system;
}

export const plain = createSystem({ module: counter });
// TODO(directive-2): `trace` is not configured on this system: in 2.0 reading it throws (1.35 gave null); add `trace: trace()` to createSystem or probe with hasFeature(system, trace)
export const runs = plain.trace;
