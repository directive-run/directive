import { createModule, t } from "./directive";
import { source } from "@directive-run/core/source";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: { tick: source({ subscribe: () => () => {} }) },
});
