import { createModule, createSystem, t } from "@directive-run/core";
import { makeConstraints, parts, warn } from "./parts";

const schema = { facts: { count: t.number() } };
// TODO(directive-2): `constraints` is not an object literal the codemod can read; if it uses constraint data `when`, the system needs `predicates: predicates()` from "@directive-run/core/predicates"
const a = createModule("a", { schema, constraints: makeConstraints() });
// TODO(directive-2): `...parts` in a module definition cannot be checked; check the sources (F11), resolver batch (F12) and data forms (F13) it holds by hand
const b = createModule("b", { schema, ...parts });
// TODO(directive-2): effects.warn is not an object literal the codemod can read; if it uses effect data `on`, the system needs `predicates: predicates()` from "@directive-run/core/predicates"
const c = createModule("c", { schema, effects: { warn } });
// TODO(directive-2): the definition passed to createModule (`parts`) is not an object literal the codemod can read; check its sources (F11), resolver batch (F12) and data forms (F13) by hand
const d = createModule("d", parts);
export const s = createSystem({ modules: { a, b, c, d } });
