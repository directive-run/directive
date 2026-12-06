import { createModule, createSystem } from "@directive-run/core";
import { history as historyFeature } from "@directive-run/core/history";
import { counter } from "./counter";

export const system = createSystem({ module: counter, history: historyFeature() });

export function goHome() {
  history.pushState({}, "", "/");
}
