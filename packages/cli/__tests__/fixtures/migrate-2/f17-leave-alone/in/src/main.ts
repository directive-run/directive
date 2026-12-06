import { createSystem } from "@directive-run/core";
import { loggingPlugin } from "@directive-run/core/plugins";
import { counter } from "./counter";

export const system = createSystem({ module: counter, plugins: [loggingPlugin()] });
