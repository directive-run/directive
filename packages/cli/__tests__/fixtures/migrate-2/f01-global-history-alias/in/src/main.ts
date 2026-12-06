import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export const system = createSystem({ module: counter, history: true });

export function goHome() {
  history.pushState({}, "", "/");
}
