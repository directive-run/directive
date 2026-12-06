import { useDirectiveRef } from "@directive-run/react";
import { counter } from "./counter";

export function App() {
  const system = useDirectiveRef({ module: counter, history: true, trace: { maxRuns: 20 } });
  return null;
}
