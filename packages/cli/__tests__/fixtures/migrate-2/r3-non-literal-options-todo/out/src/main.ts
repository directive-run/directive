import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { makeOptions } from "./options";

// TODO(directive-2): createSystem options `makeOptions(counter)` are not an object literal the codemod can read; if they set history, trace or zeroConfig, 2.0 takes history() / trace() from "@directive-run/core/history" / "@directive-run/core/trace"
// TODO(directive-2): this system needs inspect() but its options are not an object literal; add them by hand
export const system = createSystem(makeOptions(counter));
export const snapshot = system.inspect();
