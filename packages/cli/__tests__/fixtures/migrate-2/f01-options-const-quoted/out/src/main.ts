import { createSystem } from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { trace } from "@directive-run/core/trace";
import { counter } from "./counter";

const shared = { module: counter, history: history() };
export const h = createSystem(shared);
export const i = createSystem({ ...shared, trace: trace({ maxRuns: 5 }) });
export const j = createSystem({ module: counter, "history": history() });
export const k = createSystem({ module: counter, 'trace': trace() });
