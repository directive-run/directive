import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { dynamic } from "@directive-run/core/dynamic";

export const system = createSystem({ module: counter, dynamic: dynamic() });

system.constraints.register("cap", {
  when: (facts) => facts.count > 10,
  require: { type: "RESET" },
});
