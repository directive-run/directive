import type { System } from "@directive-run/core";

export interface TestSystem extends Pick<System, "facts"> {}

export function createTestSystem(initialFacts?: Record<string, unknown>): TestSystem {
  return { facts: { ...initialFacts } } as TestSystem;
}

export function createTestMultiSystem(
  systemFacts: Record<string, Record<string, unknown>>,
): Record<string, TestSystem> {
  const result: Record<string, TestSystem> = {};
  for (const [name, facts] of Object.entries(systemFacts)) {
    result[name] = createTestSystem(facts);
  }
  return result;
}
