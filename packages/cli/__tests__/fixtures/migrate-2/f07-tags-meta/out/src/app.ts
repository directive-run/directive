import { createModule, createSystem, t } from "@directive-run/core";
import { meta } from "@directive-run/core/meta";

// Tags are checked (and drive redaction) only with meta() in 2.0.
export const system = createSystem({
  module: createModule("user", {
    schema: { facts: { email: t.string().meta({ tags: ["pii"] }) } },
    init: (f) => {
      f.email = "";
    },
  }),
  meta: meta(),
});

// No tags: no meta().
export const plain = createSystem({
  module: createModule("plain", {
    schema: { facts: { n: t.number().meta({ label: "N" }) } },
    init: (f) => {
      f.n = 0;
    },
  }),
});
