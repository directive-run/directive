import { createSystem } from "@directive-run/core";
import { predicates } from "@directive-run/core/predicates";
import { m } from "./mod";
export const testSystem = createSystem({ module: m, predicates: predicates() });
