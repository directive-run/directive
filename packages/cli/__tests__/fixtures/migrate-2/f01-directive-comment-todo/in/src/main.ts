import { createModule, createSystem, t } from "@directive-run/core";
const schema = { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} };
const m = createModule("m", { schema } as any);
const isDev = true;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const a = createSystem({ module: m as any, history: isDev });
// prettier-ignore
// @ts-expect-error -- legacy option
export const b = createSystem({ module: m, history: isDev,   extra: 1 });
