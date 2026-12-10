import { createModule, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";

const NAME = "feed";

export const feed = createModule(NAME, {
  schema: { facts: { count: t.number() } },
  sources: {
    ticks: source({ attach: (publish) => () => {} }),
  },
});
