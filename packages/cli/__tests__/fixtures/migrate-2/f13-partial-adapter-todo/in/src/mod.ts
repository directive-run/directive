import { createModule, t } from "@directive-run/core";
const schema = { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} };
export const m = createModule("w", { schema, constraints: { c: { when: { count: 1 }, require: { type: "A" } } } } as any);
