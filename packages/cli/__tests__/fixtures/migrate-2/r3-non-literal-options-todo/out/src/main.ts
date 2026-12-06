import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

const options = { module: counter };
// TODO(directive-2): this system needs inspect() but its options are not an object literal; add them by hand
export const system = createSystem(options);
export const snapshot = system.inspect();
