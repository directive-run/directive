import { history } from "@directive-run/core/history";
import { useDirective } from "@directive-run/react";
import { m } from "./mod";
export function App() {
  // TODO(directive-2): the system this useDirective builds needs predicates(), inspect(); pass createSystem options with them (e.g. `{ module, predicates: predicates() }`) or add them by hand
  const system = useDirective(m, { history: history() });
  return <div>{system.inspect().unmet.length}</div>;
}
