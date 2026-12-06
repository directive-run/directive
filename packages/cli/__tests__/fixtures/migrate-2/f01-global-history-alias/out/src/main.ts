import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";
import { history as historyFeature } from "@directive-run/core/history";

export const system = createSystem({ module: counter, history: historyFeature() });

export function goHome() {
  history.pushState({}, "", "/");
}
