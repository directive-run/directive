import { createModule, createSystem, t } from "@directive-run/core";
import { source } from "@directive-run/core/source";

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
  module: mod("a", { sources: { s: source({ attach: () => () => {} }) } }),
});
// TODO(directive-2): `extras("x")` reaches a module definition as `...parts` and cannot be checked; check the sources (F11), resolver batch (F12) and data forms (F13) it holds by hand
export const b = createSystem({ module: mod("b", extras("x")) });
