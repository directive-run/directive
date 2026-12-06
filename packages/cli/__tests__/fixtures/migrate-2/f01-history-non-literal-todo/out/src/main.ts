import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

const isDev = process.env.NODE_ENV !== "production";

// TODO(directive-2): `history: isDev` is not a literal; 2.0 takes history() from "@directive-run/core/history" (e.g. `cond ? history() : undefined`)
export const system = createSystem({
  module: counter,
  history: isDev,
});
