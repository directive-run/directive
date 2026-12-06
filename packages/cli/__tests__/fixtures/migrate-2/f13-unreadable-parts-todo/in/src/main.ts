import { createModule, createSystem, t } from "@directive-run/core";
import { makeConstraints, parts, warn } from "./parts";

const schema = { facts: { count: t.number() } };
const a = createModule("a", { schema, constraints: makeConstraints() });
const b = createModule("b", { schema, ...parts });
const c = createModule("c", { schema, effects: { warn } });
const d = createModule("d", parts);
export const s = createSystem({ modules: { a, b, c, d } });
