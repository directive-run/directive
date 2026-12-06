import { useDirective } from "./local-hooks";
import { counter } from "./counter";

export function App() {
  const state = useDirective({ module: counter, history: true });
  return null;
}
