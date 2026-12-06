import { createModule, t } from "@directive-run/core";
import { sharedFeed, moreSources } from "./shared";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: {
    // TODO(directive-2): sources.feed is not an object literal; wrap it in source() from "@directive-run/core/source" unless it comes from @directive-run/sources or @directive-run/query (already wrapped)
    feed: sharedFeed,
    // TODO(directive-2): `...moreSources` in sources: cannot be checked; wrap each def it holds in source() from "@directive-run/core/source" unless it comes from @directive-run/sources or @directive-run/query (already wrapped)
    ...moreSources,
  },
});
