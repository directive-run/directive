import { createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { makeOptions } from "./options";

// Exported: callers elsewhere may pass anything.
export function make(history: unknown) {
  return createSystem({ module: counter, history });
}

// Typed boolean: history() would not type-check here.
function typed(trace: boolean) {
  return createSystem({ module: counter, trace });
}
typed(true);

// One call passes a value the codemod cannot read.
function spread(options: object) {
  return createSystem({ module: counter, ...options });
}
spread({ history: true });
spread(makeOptions());
