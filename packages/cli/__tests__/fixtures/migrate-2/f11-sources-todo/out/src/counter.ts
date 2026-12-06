import { createModule, t } from "@directive-run/core";
import { sharedFeed, moreSources } from "./shared";

// TODO(directive-2): sources.feed is not an object literal; wrap it in source() from "@directive-run/core/source" unless it comes from @directive-run/sources or @directive-run/query (already wrapped)
// TODO(directive-2): `...moreSources` in sources: cannot be checked; wrap each def it holds in source() from "@directive-run/core/source" unless it comes from @directive-run/sources or @directive-run/query (already wrapped)
export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: {
    feed: sharedFeed,
    ...moreSources,
  },
});
