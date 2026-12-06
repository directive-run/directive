import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({
  module: counter,
  // TODO(directive-2): zeroConfig no longer turns on history in development; add `history: history()` from "@directive-run/core/history" if you relied on it
  zeroConfig: true,
});
