import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

// TODO(directive-2): zeroConfig no longer turns on history in development; add `history: history()` from "@directive-run/core/history" if you relied on it
export const system = createSystem({
  module: counter,
  zeroConfig: true,
});
