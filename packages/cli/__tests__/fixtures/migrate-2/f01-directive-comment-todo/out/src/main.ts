import { createModule, createSystem, t } from "@directive-run/core";
const schema = { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} };
const m = createModule("m", { schema } as any);
const isDev = true;
// TODO(directive-2): `history: isDev` is not a literal; 2.0 takes history() from "@directive-run/core/history" (e.g. `cond ? history() : undefined`)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const a = createSystem({ module: m as any, history: isDev });
// TODO(directive-2): `history: isDev` is not a literal; 2.0 takes history() from "@directive-run/core/history" (e.g. `cond ? history() : undefined`)
// prettier-ignore
// @ts-expect-error -- legacy option
export const b = createSystem({ module: m, history: isDev,   extra: 1 });
