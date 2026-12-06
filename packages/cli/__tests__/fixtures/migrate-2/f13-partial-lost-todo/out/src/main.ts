import { createSystem } from "@directive-run/core";
import { alarm } from "./alarm";
import { boot } from "./boot";
import { predicates } from "@directive-run/core/predicates";

export const system = createSystem({ module: alarm, predicates: predicates() });
boot(alarm);
