import { createModule, createSystem, t } from "./directive";

const counter = createModule("counter", { schema: { facts: { count: t.number() } } });
export const system = createSystem({ module: counter, history: true });
system.inspect();
