/**
 * L13: the public surface itself — every export of all seven entries (the
 * root, /plugins, /testing, /adapter-utils, /worker, /migration and
 * /internals; the L13 RFC's U16) by name and kind — and the small helpers no system exercises:
 * requirement helpers, createSystemWithStatus, the requirement-status
 * plugin, typed definition helpers, shallowEqual.
 */

import { scenario, suite } from "../scenario.js";

function surface(entry: Record<string, unknown>) {
  return Object.keys(entry)
    .sort()
    .map((name) => {
      const value = entry[name];
      const kind =
        typeof value === "function"
          ? /^class\s/.test(Function.prototype.toString.call(value))
            ? "class"
            : "function"
          : value === null
            ? "null"
            : typeof value;
      const keys =
        value && typeof value === "object" ? Object.keys(value).sort() : [];

      return [name, kind, keys];
    });
}

suite("L13 the public surface", () => {
  scenario(
    "every export of the seven entries, by name and kind (U16)",
    ({ core: { createModule, t } }) => ({
      module: createModule("m", {
        schema: { facts: { n: t.number() }, derivations: {}, events: {} },
        init: (facts: any) => {
          facts.n = 0;
        },
      } as any),
    }),
    [
      {
        op: "run",
        label: "list exports",
        fn: (_s, { core, plugins, entries, external }) => {
          // The root, like /internals below: one record per name, so a name
          // one engine adds or lacks is one record a signed entry names (the
          // B6-0 feature exports FEATURE and hasFeature, RFC rows F15/F16,
          // approved 2026-12-05), not a shift of every later position.
          for (const [name, kind, keys] of surface(
            core as Record<string, unknown>,
          )) {
            external([`root ${name}`, kind, keys]);
          }
          external(["plugins", surface(plugins)]);
          for (const subpath of [
            "./testing",
            "./adapter-utils",
            "./worker",
            "./migration",
          ]) {
            external([subpath, surface(entries[subpath] ?? {})]);
          }
          // /internals: one record per name, of that name's own kind, so a
          // name one engine lacks is one missing record that a signed entry
          // names (the 13 removals the owner approved on 2026-11-03,
          // contracts/api-changes.json), not a shift of every later
          // position in one list.
          for (const [name, kind, keys] of surface(
            entries["./internals"] ?? {},
          )) {
            external([`./internals ${name}`, kind, keys]);
          }
          external(["Backoff", (core as any).Backoff]);
        },
      },
    ],
  );

  scenario(
    "requirement helpers, typed helpers and the status plugin",
    ({ core, external, handles }) => {
      const { createModule, t } = core as any;
      const status = core.createRequirementStatusPlugin();
      handles.status = status;

      return {
        module: createModule("m", {
          schema: {
            facts: { go: t.boolean(), done: t.boolean() },
            derivations: {},
            events: {},
            requirements: { LOAD: { id: t.string() } },
          },
          init: (facts: any) => {
            facts.go = false;
            facts.done = false;
          },
          constraints: {
            load: core.typedConstraint({
              when: (facts: any) => facts.go && !facts.done,
              require: core.req("LOAD")({ id: "a" }),
            } as never),
          },
          resolvers: {
            load: core.typedResolver({
              requirement: "LOAD",
              resolve: async (_req: unknown, context: any) => {
                await new Promise((resolve) => setTimeout(resolve, 5));
                context.facts.done = true;
              },
            } as never),
          },
        }),
        plugins: [status.plugin],
        $: external,
      };
    },
    [
      { op: "start" },
      {
        op: "run",
        label: "helpers",
        fn: (_s, { core, external }) => {
          const c = core as any;
          const r = c.req("LOAD")({ id: "x" });
          external(["req", r, c.isRequirementType(r, "LOAD")]);
          external(["forType", c.forType("LOAD")(r), c.forType("OTHER")(r)]);
          external(["id", c.generateRequirementId(r)]);
          const set = new c.RequirementSet();
          set.add({ id: "LOAD:x", requirement: r, fromConstraint: "c" });
          external(["set", set.size ?? null, set.has?.("LOAD:x") ?? null]);
          external([
            "shallowEqual",
            c.shallowEqual({ a: 1 }, { a: 1 }),
            c.shallowEqual({ a: 1 }, { a: 2 }),
          ]);
        },
      },
      { op: "set", key: "go", value: true },
      { op: "advance", ms: 2 },
      {
        op: "run",
        label: "status while loading",
        fn: (_s, { handles, external }) =>
          external(["status", handles.status.getStatus("LOAD")]),
      },
      { op: "settle" },
      {
        op: "run",
        label: "status after",
        fn: (_s, { handles, external }) =>
          external(["status", handles.status.getStatus("LOAD")]),
      },
    ],
  );

  scenario(
    "createSystemWithStatus wires the status plugin in",
    ({ core: { createModule, t } }) => ({
      module: createModule("m", {
        schema: { facts: { n: t.number() }, derivations: {}, events: {} },
        init: (facts: any) => {
          facts.n = 0;
        },
      } as any),
    }),
    [
      {
        op: "run",
        label: "a second system with status",
        fn: async (_s, { core, external }) => {
          const { createModule, t } = core as any;
          const made = (core as any).createSystemWithStatus({
            module: createModule("s", {
              schema: { facts: { n: t.number() }, derivations: {}, events: {} },
              init: (facts: any) => {
                facts.n = 1;
              },
            }),
          });
          external(["keys", Object.keys(made).sort()]);
          made.system?.start?.();
          await made.system?.settle?.();
          external(["n", made.system?.facts?.n ?? null]);
          made.system?.destroy?.();
        },
      },
    ],
  );
});
