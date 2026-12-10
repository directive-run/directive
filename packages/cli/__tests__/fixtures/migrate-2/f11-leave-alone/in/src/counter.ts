import { createModule, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";
import { sourceFromDOAlarm } from "@directive-run/sources";

export const counter = createModule("counter", {
  schema: { facts: { count: t.number() } },
  sources: {
    alarm: sourceFromDOAlarm({ intervalMs: 1000 }),
    done: source({ subscribe: () => () => {} }),
  },
});

export const config = { sources: ["a.ts", "b.ts"] };
