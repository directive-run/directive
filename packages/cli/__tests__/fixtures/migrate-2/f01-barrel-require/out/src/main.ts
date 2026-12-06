import { history } from "@directive-run/core/history";
import { inspect } from "@directive-run/core/inspect";
import { createModule, createSystem, t } from "./directive";

const counter = createModule("counter", { schema: { facts: { count: t.number() } } });
export const system = createSystem({
  module: counter,
  history: history(),
  inspect: inspect(),
});
system.inspect();
