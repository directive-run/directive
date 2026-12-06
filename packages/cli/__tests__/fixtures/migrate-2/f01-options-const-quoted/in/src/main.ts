import { createSystem } from "@directive-run/core";
import { counter } from "./counter";

const shared = { module: counter, history: true };
export const h = createSystem(shared);
export const i = createSystem({ ...shared, trace: { maxRuns: 5 } });
export const j = createSystem({ module: counter, "history": true });
export const k = createSystem({ module: counter, 'trace': true });
