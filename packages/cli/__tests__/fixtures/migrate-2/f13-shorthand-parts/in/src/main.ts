import { createModule, createSystem, t } from "@directive-run/core";
const schema = { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} };
const sources = { tick: { subscribe: () => () => {} } };
const constraints = { c: { when: { count: 1 }, require: { type: "A" } } };
const resolvers = { a: { requirement: "A", batch: { enabled: true, windowMs: 5 }, resolve: async () => {} } };
const m = createModule("m", { schema, sources, constraints, resolvers } as any);
export const s = createSystem({ module: m });
