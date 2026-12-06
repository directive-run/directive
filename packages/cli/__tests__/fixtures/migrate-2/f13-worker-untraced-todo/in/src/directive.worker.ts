import {
  handleWorkerMessages,
  registerWorkerModule,
} from "@directive-run/core/worker";
import { alarm } from "./alarm";
import { loadModule } from "./loader";

registerWorkerModule("alarm", alarm);
registerWorkerModule("remote", loadModule());

export function start(features: Parameters<typeof handleWorkerMessages>[0]) {
  handleWorkerMessages(features);
}
