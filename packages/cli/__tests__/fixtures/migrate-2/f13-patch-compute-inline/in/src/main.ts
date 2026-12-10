import { createModule, createSystem, t } from "@directive-run/core";

export const system = createSystem({
  module: createModule("form", {
    schema: { facts: { name: t.string(), age: t.number() } },
    events: { reset: { patch: { name: "" } } },
    derive: {
      adult: { compute: { age: { $gte: 18 } } },
      greeting: { compute: { $template: "Hi {{name}}" } },
    },
  }),
});
