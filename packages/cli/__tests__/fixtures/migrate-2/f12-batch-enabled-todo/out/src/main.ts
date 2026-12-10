import { createModule, createSystem, t } from "@directive-run/core";
import { batch } from "@directive-run/core/batch";
const schema = { facts: { count: t.number() }, derivations: {}, events: {}, requirements: {} };
const flag = false;
const cfg = { enabled: false, windowMs: 10 };
// TODO(directive-2): resolver `c`'s `batch` does not set `enabled: true` literally; if batching is on, wrap it in batch() from "@directive-run/core/batch"
// TODO(directive-2): resolver `d`'s `batch` does not set `enabled: true` literally; if batching is on, wrap it in batch() from "@directive-run/core/batch"
// TODO(directive-2): resolver `f`'s `batch` does not set `enabled: true` literally; if batching is on, wrap it in batch() from "@directive-run/core/batch"
const m = createModule("m", {
  schema,
  resolvers: {
    a: { requirement: "A", batch: { enabled: false, windowMs: 10 }, resolve: async () => {} },
    b: { requirement: "B", batch: batch({ enabled: true, windowMs: 10 }), resolve: async () => {} },
    c: { requirement: "C", batch: { windowMs: 10 }, resolve: async () => {} },
    d: { requirement: "D", batch: { enabled: flag, windowMs: 10 }, resolve: async () => {} },
    e: { requirement: "E", batch: cfg, resolve: async () => {} },
    f: { requirement: "F", batch: { ...cfg }, resolve: async () => {} },
    g: { requirement: "G", batch: { "enabled": false, windowMs: 10 }, resolve: async () => {} },
    h: { requirement: "H", batch: { enabled: false as boolean, windowMs: 10 }, resolve: async () => {} },
  },
} as any);
export const s = createSystem({ module: m });
