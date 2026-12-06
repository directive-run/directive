import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

const options = { module: counter };
export const system = createSystem(options);
export const snapshot = system.inspect();
