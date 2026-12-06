import { createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { someOptions } from "./options";

export function make(opts?: { maxRuns?: number; plugins?: unknown[] }) {
  const plugins = opts?.plugins;
  return createSystem({
    module: counter,
    trace: opts?.maxRuns ? { maxRuns: opts.maxRuns } : true,
    history: opts ? (opts.maxRuns ? true : false) : undefined,
    ...(plugins ? { plugins } : {}),
  });
}

export const other = createSystem({
  module: counter,
  history: process.env.CI ? true : someOptions(),
});
