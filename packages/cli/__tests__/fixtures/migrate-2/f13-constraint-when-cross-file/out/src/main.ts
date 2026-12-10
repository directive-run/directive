import { createSystem } from "@directive-run/core";
import { predicates } from "@directive-run/core/predicates";
import { alarm } from "./alarm";

export const system = createSystem({
  modules: { alarm },
  predicates: predicates(),
});
