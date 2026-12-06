import {
  handleWorkerMessages,
  registerWorkerModule,
} from "@directive-run/core/worker";
import { alarm } from "./alarm";
import { loadModule } from "./loader";

registerWorkerModule("alarm", alarm);
// TODO(directive-2): the module registered here (`loadModule()`) cannot be checked; if it uses a data form (F13), pass `predicates: predicates()` from "@directive-run/core/predicates" to handleWorkerMessages, and if its code uses the dynamic members (F9), `dynamic: dynamic()` from "@directive-run/core/dynamic"
registerWorkerModule("remote", loadModule());

export function start(features: Parameters<typeof handleWorkerMessages>[0]) {
  // TODO(directive-2): the worker's system needs predicates() but the features passed to handleWorkerMessages are not an object literal; add `predicates: predicates()` (from "@directive-run/core/predicates") by hand
  handleWorkerMessages(features);
}
