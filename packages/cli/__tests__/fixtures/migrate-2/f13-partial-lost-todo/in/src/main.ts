import { createSystem } from "@directive-run/core";
import { alarm } from "./alarm";
import { boot } from "./boot";

export const system = createSystem({ module: alarm });
boot(alarm);
