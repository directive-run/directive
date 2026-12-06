import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { makeOptions } from "./options";

export const system = createSystem(makeOptions(counter));
export const snapshot = system.inspect();
