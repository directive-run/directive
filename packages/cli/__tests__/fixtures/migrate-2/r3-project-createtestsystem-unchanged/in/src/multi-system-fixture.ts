import type { System } from "@directive-run/core";
import { createTestSystem } from "./testing.js";

export function createSystems(): Record<string, Pick<System, "facts">> {
  return {
    api: createTestSystem({ errorRate: 0.05, requestCount: 1000 }),
    worker: createTestSystem(),
  };
}
