import { createModule, createSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { counter } from "./counter";

export const system = createSystem({ module: counter, history: history({ maxSnapshots: 50 }) });
