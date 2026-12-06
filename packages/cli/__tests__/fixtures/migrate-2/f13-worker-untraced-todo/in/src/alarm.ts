import { createModule, t } from "@directive-run/core";

export const alarm = createModule("alarm", {
  schema: { facts: { temp: t.number() } },
  derive: {
    hot: { compute: { temp: { $gt: 90 } } },
  },
});
