import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { history } from "@directive-run/core/history";

export const a = createSystem({ module: counter, history: false });
export const b = createSystem({ module: counter, history: history() });
