import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter });

system.events.register("x");
system.facts.count = 1;
