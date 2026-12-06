import { createModule, createSystem, t } from "@directive-run/core";
const schema = { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} };
const flag = false;
const cfg = { enabled: false, windowMs: 10 };
const m = createModule("m", {
  schema,
  resolvers: {
    a: { requirement: "A", batch: { enabled: false, windowMs: 10 }, resolve: async () => {} },
    b: { requirement: "B", batch: { enabled: true, windowMs: 10 }, resolve: async () => {} },
    c: { requirement: "C", batch: { windowMs: 10 }, resolve: async () => {} },
    d: { requirement: "D", batch: { enabled: flag, windowMs: 10 }, resolve: async () => {} },
    e: { requirement: "E", batch: cfg, resolve: async () => {} },
    f: { requirement: "F", batch: { ...cfg }, resolve: async () => {} },
    g: { requirement: "G", batch: { "enabled": false, windowMs: 10 }, resolve: async () => {} },
    h: { requirement: "H", batch: { enabled: false as boolean, windowMs: 10 }, resolve: async () => {} },
  },
} as any);
export const s = createSystem({ module: m });
