import { dynamic } from "@directive-run/core/dynamic";
import { predicates } from "@directive-run/core/predicates";
import {
  handleWorkerMessages,
  registerWorkerModule,
} from "@directive-run/core/worker";
import { counter } from "./counter";

registerWorkerModule("counter", counter);
handleWorkerMessages({ predicates: predicates(), dynamic: dynamic() });
