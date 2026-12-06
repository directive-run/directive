import { createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { makeOptions } from "./options";

// Exported: callers elsewhere may pass anything.
export function make(history: unknown) {
  // TODO(directive-2): `history` is not a literal; 2.0 takes history() from "@directive-run/core/history" (e.g. `cond ? history() : undefined`)
  return createSystem({ module: counter, history });
}

// Typed boolean: history() would not type-check here.
function typed(trace: boolean) {
  // TODO(directive-2): `trace` is not a literal; 2.0 takes trace() from "@directive-run/core/trace" (e.g. `cond ? trace() : undefined`)
  return createSystem({ module: counter, trace });
}
typed(true);

// One call passes a value the codemod cannot read.
function spread(options: object) {
  // TODO(directive-2): `...options` in createSystem options cannot be checked; if it carries history, trace or zeroConfig, 2.0 takes history() / trace() feature values
  return createSystem({ module: counter, ...options });
}
spread({ history: true });
spread(makeOptions());
