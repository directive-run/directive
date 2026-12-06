import { useDirectiveRef } from "@directive-run/react";
import { counter } from "./counter";
import { observe } from "@directive-run/core/observe";
import { history } from "@directive-run/core/history";

export function App() {
  const system = useDirectiveRef({ module: counter, history: history(), observe: observe() });
  system.observe(() => {});
  return null;
}
