import { useDirective } from "@directive-run/react";
import { m } from "./mod";
export function App() {
  const system = useDirective(m, { history: true });
  return <div>{system.inspect().unmet.length}</div>;
}
