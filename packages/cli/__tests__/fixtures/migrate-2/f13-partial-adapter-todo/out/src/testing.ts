import { createSystem } from "@directive-run/core";
import { m } from "./mod";
import { predicates } from "@directive-run/core/predicates";
export const testSystem = createSystem({ module: m, predicates: predicates() });
