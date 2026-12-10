import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

export function makeSystem() {
  return createSystem({ module: counter });
}

export const testSystem = createSystem({
  module: counter,
});
