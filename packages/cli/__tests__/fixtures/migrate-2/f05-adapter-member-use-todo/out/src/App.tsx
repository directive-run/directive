import { useDirective } from "@directive-run/react";
import { counter } from "./counter";

export function App() {
  // TODO(directive-2): the system this useDirective builds needs inspect(); pass createSystem options with them (e.g. `{ module, inspect: inspect() }`) or add them by hand
  const system = useDirective(counter);
  return <pre>{JSON.stringify(system.inspect())}</pre>;
}
