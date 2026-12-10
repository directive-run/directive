import { createModule, t } from "@directive-run/core";

export function makeAlarm() {
  return createModule("alarm", {
    schema: { facts: { temp: t.number() } },
    effects: {
      warn: { on: { temp: { $gt: 90 } }, run: () => {} },
    },
  });
}
