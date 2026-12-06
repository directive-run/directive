import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter });

system.constraints.register("cap", {
  when: (facts) => facts.count > 10,
  require: { type: "RESET" },
});
