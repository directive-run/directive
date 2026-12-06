import { createSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { trace } from "@directive-run/core/trace";
import { counter } from "./counter";
import { someOptions } from "./options";

export function make(opts?: { maxRuns?: number; plugins?: unknown[] }) {
  const plugins = opts?.plugins;
  return createSystem({
    module: counter,
    trace: opts?.maxRuns ? trace({ maxRuns: opts.maxRuns }) : trace(),
    history: opts ? (opts.maxRuns ? history() : false) : undefined,
    ...(plugins ? { plugins } : {}),
  });
}

// TODO(directive-2): `history: process.env.CI ? true : someOptions()` is not a literal; 2.0 takes history() from "@directive-run/core/history" (e.g. `cond ? history() : undefined`)
export const other = createSystem({
  module: counter,
  history: process.env.CI ? true : someOptions(),
});
