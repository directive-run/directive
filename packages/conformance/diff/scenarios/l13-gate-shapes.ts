/**
 * The L13 gate's scenarios for approved rows that show through an L13
 * subpath, as definitions: the scenario file (l13-gate-rows.test.ts) runs
 * each as written, and the self-test (diff/self/l13-gate.test.ts) runs a
 * nearby shape of each under the same name, which the signed entries must
 * not cover.
 */

import type { AnySystem, BuildContext, Step } from "../scenario.js";

export interface Shape {
  name: string;
  build: (ctx: BuildContext) => Record<string, unknown>;
  steps: Step[];
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const AS_TESTING =
  "settleWithFakeTimers while a batched resolver's handler runs (row (as) through /testing)";

/**
 * Row (as) through /testing: one LOAD requirement, resolved by a batched
 * handler that takes 60 ms. 20 ms in (the 10 ms window has closed and the
 * handler is running), `settleWithFakeTimers(system, noop, { totalTime })`
 * is called with an advance function that does nothing.
 */
export function asThroughTesting(totalTime = 30): Shape {
  return {
    name: AS_TESTING,
    build: ({ core: { createModule, t } }) => ({
      module: createModule("m", {
        schema: {
          facts: { go: t.boolean(), done: t.boolean() },
          derivations: {},
          events: {},
          requirements: { LOAD: {} },
        },
        init: (facts: any) => {
          facts.go = false;
          facts.done = false;
        },
        constraints: {
          load: {
            when: (facts: any) => facts.go && !facts.done,
            require: { type: "LOAD" },
          },
        },
        resolvers: {
          load: {
            requirement: "LOAD",
            batch: { enabled: true, windowMs: 10 },
            resolveBatch: async (_reqs: unknown, context: any) => {
              await wait(60);
              context.facts.done = true;
            },
          },
        },
      } as any),
    }),
    steps: [
      { op: "start" },
      { op: "set", key: "go", value: true },
      { op: "advance", ms: 20 },
      {
        op: "run",
        label: "settleWithFakeTimers with an advance that does nothing",
        fn: async (system: AnySystem, ctx: BuildContext) => {
          const { settleWithFakeTimers } = ctx.entries["./testing"] as any;
          let outcome = "returned";
          try {
            await settleWithFakeTimers(system, () => {}, { totalTime });
          } catch (error) {
            outcome = `threw: ${(error as Error).message}`;
          }
          ctx.external(["settleWithFakeTimers", outcome]);
        },
      },
      { op: "advance", ms: 100 },
      {
        op: "run",
        label: "after the batch has finished both return",
        fn: async (system: AnySystem, ctx: BuildContext) => {
          const { settleWithFakeTimers } = ctx.entries["./testing"] as any;
          await settleWithFakeTimers(system, () => {}, { totalTime });
          ctx.external(["settled after the batch", system.facts.done]);
        },
      },
    ],
  };
}

export const Z_WORKER =
  "a worker's SETTLE with a resolver in flight, then DESTROY (row z through /worker)";

/**
 * Row z through /worker: the worker's system has one resolver that takes
 * 200 ms. SETTLE arrives 10 ms in, DESTROY 100 ms later, and the clock then
 * moves 6 s. Every message the worker posts is one record of its own kind.
 */
export function zThroughWorker(settle: Record<string, unknown> = {}): Shape {
  return {
    name: Z_WORKER,
    build: ({ core: { createModule, t } }) => ({
      module: createModule("page", {
        schema: { facts: { n: t.number() }, derivations: {}, events: {} },
        init: (facts: any) => {
          facts.n = 0;
        },
      } as any),
    }),
    steps: [
      {
        op: "run",
        label: "INIT, START and a write that starts the resolver",
        fn: async (_system: AnySystem, ctx: BuildContext) => {
          const { createModule, t } = ctx.core as any;
          const worker = ctx.entries["./worker"] as any;
          const scope = globalThis as any;
          ctx.handles.saved = {
            self: Object.getOwnPropertyDescriptor(scope, "self"),
            postMessage: Object.getOwnPropertyDescriptor(scope, "postMessage"),
          };
          let onmessage: ((event: { data: unknown }) => unknown) | null = null;
          Object.defineProperty(scope, "postMessage", {
            configurable: true,
            writable: true,
            value: (message: { type: string; [key: string]: unknown }) => {
              const { type, ...rest } = message;
              ctx.external([`worker ${type}`, rest]);
            },
          });
          Object.defineProperty(scope, "self", {
            configurable: true,
            writable: true,
            value: {
              set onmessage(handler: (event: { data: unknown }) => unknown) {
                onmessage = handler;
              },
              get onmessage() {
                return onmessage as (event: { data: unknown }) => unknown;
              },
            },
          });
          ctx.handles.send = (message: unknown) =>
            onmessage?.({ data: message });
          worker.registerWorkerModule(
            "zw",
            createModule("zw", {
              schema: {
                facts: { go: t.boolean(), done: t.boolean() },
                derivations: {},
                events: {},
                requirements: { LOAD: {} },
              },
              init: (facts: any) => {
                facts.go = false;
                facts.done = false;
              },
              constraints: {
                load: {
                  when: (facts: any) => facts.go && !facts.done,
                  require: { type: "LOAD" },
                },
              },
              resolvers: {
                load: {
                  requirement: "LOAD",
                  resolve: async (_req: unknown, context: any) => {
                    await wait(200);
                    context.facts.done = true;
                  },
                },
              },
            } as any),
          );
          worker.handleWorkerMessages();
          await ctx.handles.send({
            type: "INIT",
            config: { moduleNames: ["zw"] },
          });
          await ctx.handles.send({ type: "START" });
          await ctx.handles.send({
            type: "SET_FACT",
            key: "zw::go",
            value: true,
          });
        },
      },
      { op: "advance", ms: 10 },
      {
        op: "run",
        label: "SETTLE while the resolver is in flight",
        fn: (_system: AnySystem, ctx: BuildContext) => {
          // Not awaited: the worker answers when its settle() does.
          void ctx.handles.send({ type: "SETTLE", requestId: "s1", ...settle });
        },
      },
      { op: "advance", ms: 100 },
      {
        op: "run",
        label: "DESTROY",
        fn: async (_system: AnySystem, ctx: BuildContext) => {
          await ctx.handles.send({ type: "DESTROY" });
        },
      },
      { op: "tick" },
      { op: "advance", ms: 6000 },
      {
        op: "run",
        label: "put the globals back",
        fn: (_system: AnySystem, ctx: BuildContext) => {
          const scope = globalThis as any;
          for (const key of ["self", "postMessage"] as const) {
            const saved = ctx.handles.saved[key];
            if (saved === undefined) {
              delete scope[key];
            } else {
              Object.defineProperty(scope, key, saved);
            }
          }
        },
      },
    ],
  };
}
