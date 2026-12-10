import { source } from "@directive-run/core/source";
import { createModule, t } from "./directive";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: { tick: source({ subscribe: () => () => {} }) },
});
