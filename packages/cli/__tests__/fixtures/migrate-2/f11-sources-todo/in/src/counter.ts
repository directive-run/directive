import { createModule, t } from "@directive-run/core";
import { sharedFeed, moreSources } from "./shared";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: {
    feed: sharedFeed,
    ...moreSources,
  },
});
