import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { history } from "@directive-run/core/history";

export const system = createSystem({ module: counter, history: history({ maxSnapshots: 50 }) });
