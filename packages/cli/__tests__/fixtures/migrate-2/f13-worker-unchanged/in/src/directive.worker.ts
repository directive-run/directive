import { createModule, t } from "@directive-run/core";
import {
  handleWorkerMessages,
  registerWorkerModule,
} from "@directive-run/core/worker";

const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  constraints: {
    cap: { when: (facts) => facts.count > 10, require: { type: "RESET" } },
  },
  events: {
    reset: (facts) => {
      facts.count = 0;
    },
  },
});

registerWorkerModule("counter", counter);
handleWorkerMessages();
