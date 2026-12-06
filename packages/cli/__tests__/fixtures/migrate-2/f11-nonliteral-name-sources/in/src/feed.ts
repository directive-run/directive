import { createModule, t } from "@directive-run/core";

const NAME = "feed";

export const feed = createModule(NAME, {
  schema: { facts: { count: t.number() } },
  sources: {
    ticks: { attach: (publish) => () => {} },
  },
});
