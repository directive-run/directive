import { createSystem } from "@directive-run/core";
import { predicates } from "@directive-run/core/predicates";
import { alarm } from "./alarm";
import { boot } from "./boot";

export const system = createSystem({ module: alarm, predicates: predicates() });
boot(alarm);
