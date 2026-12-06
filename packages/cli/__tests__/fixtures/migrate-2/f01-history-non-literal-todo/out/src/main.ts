import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

const isDev = process.env.NODE_ENV !== "production";

export const system = createSystem({
  module: counter,
  // TODO(directive-2): `history: isDev` is not a literal; 2.0 takes history() from "@directive-run/core/history" (e.g. `cond ? history() : undefined`)
  history: isDev,
});
