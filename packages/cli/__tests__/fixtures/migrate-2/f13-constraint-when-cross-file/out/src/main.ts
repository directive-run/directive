import { createSystem } from "@directive-run/core";
import { alarm } from "./alarm";
import { predicates } from "@directive-run/core/predicates";

export const system = createSystem({ modules: { alarm }, predicates: predicates() });
