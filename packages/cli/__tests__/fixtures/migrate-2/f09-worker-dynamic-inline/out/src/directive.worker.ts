import { createModule, t } from "@directive-run/core";
import { dynamic } from "@directive-run/core/dynamic";
import { predicates } from "@directive-run/core/predicates";
import {
  handleWorkerMessages,
  registerWorkerModule,
} from "@directive-run/core/worker";

const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  hooks: {
    onInit: (system) => {
      system.constraints.register("cap", {
        when: { count: { $gt: 10 } },
        require: { type: "RESET" },
      });
    },
  },
});

registerWorkerModule("counter", counter);
handleWorkerMessages({ predicates: predicates(), dynamic: dynamic() });
