import { createModule, createSystem, t } from "@directive-run/core";

const extras = (key: string) => ({ sources: { [key]: { attach: () => () => {} } } });

// `parts` is read twice (spread, and parts.init): wrapping its sources is
// safe for both uses. A computed argument gets its own TODO at the call.
function mod(id: string, parts: Record<string, unknown> = {}) {
  return createModule(id, {
    ...parts,
    schema: { facts: { n: t.number() } },
    init: (f) => {
      f.n = 0;
      (parts.init as ((f: unknown) => void) | undefined)?.(f);
    },
  });
}

export const a = createSystem({
  module: mod("a", { sources: { s: { attach: () => () => {} } } }),
});
export const b = createSystem({ module: mod("b", extras("x")) });
