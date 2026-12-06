import { useDirective } from "@directive-run/react";
import { counter } from "./counter";

export function App() {
  const system = useDirective(counter);
  return <pre>{JSON.stringify(system.inspect())}</pre>;
}
