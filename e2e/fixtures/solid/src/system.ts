import {
  createRequirementStatusPlugin,
  createSystem,
} from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { inspect } from "@directive-run/core/inspect";
import { testModule } from "../../../shared/test-module";

const statusPlugin = createRequirementStatusPlugin();

export const system = createSystem({
  module: testModule,
  plugins: [statusPlugin.plugin],
  history: history({ maxSnapshots: 50 }),
  inspect: inspect(),
});

export { statusPlugin };

system.start();
