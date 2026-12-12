/**
 * 2.0 installs no built-in feature unless the system is given it (RFC B5
 * §1): a system built without them has each feature slot absent, or the
 * slot's members throw featureMissing (`code` E_FEATURE_MISSING, `feature`
 * the slot). Read through the public API only (`createSystem`,
 * `createModule`, `t`, `hasFeature` and the system's members), so it holds
 * for whichever build the alias loads: source, dist, development or
 * production.
 *
 * `self/engine-identity.test.ts` runs it on the v2 projects;
 * `scripts/__tests__/v2-defaults.test.ts` proves it fails on a scratch copy
 * of core-next's dist that pre-fills one slot at load time.
 */

/** The engine is loaded by alias (or from a scratch copy): untyped here. */
type Any = any;

/** Every built-in slot a system can be given. */
export const BUILT_IN_SLOTS = [
  "history",
  "trace",
  "inspect",
  "observe",
  "meta",
  "dynamic",
  "predicates",
  "distributable",
  "batch",
  "source",
] as const;

/** The system members each slot adds; a read must find nothing or throw. */
const MEMBER_READS: [
  slot: string,
  member: string,
  read: (s: Any) => unknown,
][] = [
  ["history", "history", (s) => s.history],
  ["history", "onHistoryChange", (s) => s.onHistoryChange],
  ["trace", "trace", (s) => s.trace],
  ["inspect", "inspect", (s) => s.inspect],
  ["observe", "observe", (s) => s.observe],
  ["meta", "meta", (s) => s.meta],
  [
    "distributable",
    "getDistributableSnapshot",
    (s) => s.getDistributableSnapshot,
  ],
  [
    "distributable",
    "watchDistributableSnapshot",
    (s) => s.watchDistributableSnapshot,
  ],
  ...["constraints", "resolvers", "derive", "effects"].flatMap((kind) =>
    [
      "register",
      "assign",
      "unregister",
      "call",
      "isDynamic",
      "listDynamic",
    ].map((name): [string, string, (s: Any) => unknown] => [
      "dynamic",
      `${kind}.${name}`,
      (s) => s[kind]?.[name],
    ]),
  ),
];

/** "absent", "featureMissing", or what happened instead. */
function outcome(read: () => unknown, slot: string): string {
  try {
    const value = read();

    return value === undefined ? "absent" : `is present (${typeof value})`;
  } catch (e) {
    const error = e as { code?: unknown; feature?: unknown };

    return error?.code === "E_FEATURE_MISSING" && error.feature === slot
      ? "featureMissing"
      : `threw something else: ${String(e)}`;
  }
}

/** A definition-level slot: building with it unwrapped must throw. */
function build(core: Any, slot: string, extra: object): string | undefined {
  const mod = core.createModule("m", {
    schema: {
      facts: { n: core.t.number() },
      derivations: { d: core.t.boolean() },
      events: {},
      requirements: { R: {} },
    },
    init: (f: Any) => {
      f.n = 0;
    },
    ...extra,
  });
  const result = outcome(() => {
    core.createSystem({ module: mod }).destroy();
  }, slot);

  return result === "featureMissing"
    ? undefined
    : `${slot}: a system using it unconfigured did not throw featureMissing (${result})`;
}

/** One line per slot a default system has; empty when it has none. */
export function defaultFeatureProblems(core: Any): string[] {
  const problems: string[] = [];
  const plain = () =>
    core.createModule("c", {
      schema: {
        facts: { n: core.t.number() },
        derivations: {},
        events: {},
        requirements: {},
      },
      init: (f: Any) => {
        f.n = 0;
      },
    });
  const systems: [string, Any][] = [
    ["single", core.createSystem({ module: plain() })],
    ["namespaced", core.createSystem({ modules: { c: plain() } })],
  ];
  for (const [form, system] of systems) {
    for (const slot of BUILT_IN_SLOTS) {
      if (core.hasFeature(system, slot) !== false) {
        problems.push(`${form}: hasFeature(system, "${slot}") is not false`);
      }
    }
    for (const [slot, member, read] of MEMBER_READS) {
      const result = outcome(() => read(system), slot);
      if (result !== "absent" && result !== "featureMissing") {
        problems.push(`${form}: system.${member} (${slot}) ${result}`);
      }
    }
    system.destroy();
  }
  for (const problem of [
    build(core, "predicates", {
      constraints: { c: { when: { n: 1 }, require: { type: "R" } } },
    }),
    build(core, "batch", {
      resolvers: {
        r: {
          requirement: "R",
          batch: { enabled: true, windowMs: 10 },
          resolveBatch: async () => {},
        },
      },
    }),
    build(core, "source", {
      sources: { s: { subscribe: () => () => {} } },
    }),
  ]) {
    if (problem !== undefined) {
      problems.push(problem);
    }
  }

  return problems;
}
