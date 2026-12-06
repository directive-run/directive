import { createModule, t } from "@directive-run/core";

export function makeAlarm() {
  return createModule("alarm", {
    schema: { facts: { temp: t.number() } },
    effects: {
      // TODO(directive-2): effect data `on` needs predicates() on the system it runs on; add `predicates: predicates()` from "@directive-run/core/predicates" to that createSystem
      warn: { on: { temp: { $gt: 90 } }, run: () => {} },
    },
  });
}
