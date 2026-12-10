import { createModule, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: {
    clock: source({ subscribe: (emit) => setInterval(() => emit(Date.now()), 1000) }),
    feed: source({
      subscribe: (emit) => () => {},
    }),
  },
});
