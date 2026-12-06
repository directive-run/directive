import { history } from "@directive-run/core/history";
import { trace } from "@directive-run/core/trace";
import { useDirectiveRef } from "@directive-run/react";
import { counter } from "./counter";

export function App() {
  const system = useDirectiveRef({ module: counter, history: history(), trace: trace({ maxRuns: 20 }) });
  return null;
}
