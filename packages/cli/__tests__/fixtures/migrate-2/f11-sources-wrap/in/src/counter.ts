import { createModule, t } from "@directive-run/core";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: {
    clock: { subscribe: (emit) => setInterval(() => emit(Date.now()), 1000) },
    feed: {
      subscribe: (emit) => () => {},
    },
  },
});
