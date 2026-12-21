/**
 * The rule table for `directive migrate 2` (RFC B5 §1 break rows, §5.2
 * codemod rules). The engine in `engine.ts` reads only these tables: a new
 * break row is a new table entry, not new traversal code.
 *
 * Every feature lives at `@directive-run/core/<feature>` and exports a
 * factory of the same name (`history()`, `source()`, …). F8 (restore) is
 * dropped: restore stays built in (Q3).
 */

export type FeatureName =
  | "predicates"
  | "inspect"
  | "observe"
  | "meta"
  | "dynamic"
  | "distributable"
  | "history"
  | "trace"
  | "source"
  | "batch";

/** Order used when several features are added to one system or file. */
export const FEATURE_ORDER: readonly FeatureName[] = [
  "predicates",
  "inspect",
  "observe",
  "meta",
  "dynamic",
  "distributable",
  "history",
  "trace",
  "source",
  "batch",
];

export function featureModule(feature: FeatureName): string {
  return `@directive-run/core/${feature}`;
}

export const TODO_PREFIX = "TODO(directive-2):";

/** Where `createSystem`-like factories come from. */
export const CORE_MODULE = /^@directive-run\/core(\/.*)?$/;

/**
 * Calls that build a system. `implicit` lists features the factory installs
 * itself (RFC §1.1: `createTestSystem` installs inspect + observe). Proven
 * by origin (imports, aliases, barrels, require) or by the type checker.
 */
export const SYSTEM_FACTORIES: ReadonlyArray<{
  name: string;
  implicit: readonly FeatureName[];
}> = [
  { name: "createSystem", implicit: [] },
  { name: "createTestSystem", implicit: ["inspect", "observe"] },
];

/**
 * Q6: a configured feature that installs another itself (`trace()` brings
 * `inspect()` when the inspect slot is empty), so the codemod never adds it.
 */
export const BRINGS: Partial<Record<FeatureName, readonly FeatureName[]>> = {
  trace: ["inspect"],
};

/**
 * F9, F13 at a worker: `handleWorkerMessages(features?)` from
 * `@directive-run/core/worker` builds the worker's system from the modules
 * `registerWorkerModule(name, module)` registers. A feature value cannot
 * cross postMessage, so that call's argument takes the only features the
 * worker's system can be given: `{ predicates: predicates() }` when a
 * registered module uses a data form, `{ dynamic: dynamic() }` when the
 * worker's code uses the six dynamic names. The worker installs inspect,
 * distributable and history itself.
 */
export const WORKER = {
  handler: "handleWorkerMessages",
  register: "registerWorkerModule",
  features: ["predicates", "dynamic"] as readonly FeatureName[],
};

/**
 * F14: adapter calls that forward an options argument into createSystem,
 * so the option rules (F1, F3, F4) apply to it. They also build systems:
 * features their system needs go into the options object that holds
 * `module`/`modules`, or a TODO when there is none.
 *
 * Derived from the adapters' source; `migrate-2-adapter-options.test.ts`
 * fails when an adapter export forwards options into createSystem and is
 * not listed here, or when an entry names no such export. `args` are the
 * options arguments (`new` calls too); `orModule` are those that may hold
 * a module instead (`useDirectiveRef(counter)`), so an unreadable value
 * there is not flagged. An unreadable value at any other options argument
 * gets the same TODO as unreadable createSystem options.
 * - react: useDirective, useDirectiveRef, useHydratedSystem (options or
 *   module first, config second)
 * - vue, svelte, solid: useDirective, useHydratedSystem (config second)
 * - react, vue, svelte, solid: useQuerySystem (config first; it reaches
 *   createSystem through @directive-run/query's createQuerySystem)
 * - lit: SystemController (options or module second), ModuleController
 *   and createModuleController (config third)
 */
export const ADAPTER_MODULE = /^@directive-run\/(react|vue|svelte|solid|lit)$/;
export type AdapterName = "react" | "vue" | "svelte" | "solid" | "lit";
export const ADAPTER_FACTORIES: ReadonlyArray<{
  adapter: AdapterName;
  callee: string;
  args: readonly number[];
  orModule?: readonly number[];
}> = [
  ...["useDirective", "useDirectiveRef", "useHydratedSystem"].map((callee) => ({
    adapter: "react" as const,
    callee,
    args: [0, 1],
    orModule: [0],
  })),
  ...(["vue", "svelte", "solid"] as const).flatMap((adapter) =>
    ["useDirective", "useHydratedSystem"].map((callee) => ({
      adapter,
      callee,
      args: [1],
    })),
  ),
  ...(["react", "vue", "svelte", "solid"] as const).map((adapter) => ({
    adapter,
    callee: "useQuerySystem",
    args: [0],
  })),
  { adapter: "lit", callee: "SystemController", args: [1], orModule: [1] },
  { adapter: "lit", callee: "ModuleController", args: [2] },
  { adapter: "lit", callee: "createModuleController", args: [2] },
];

/** F1, F4 (and F14 at adapter calls): option keys whose value becomes a feature. */
export const OPTION_RULES: ReadonlyArray<{
  row: string;
  key: string;
  feature: FeatureName;
}> = [
  { row: "F1", key: "history", feature: "history" },
  { row: "F4", key: "trace", feature: "trace" },
];

/** F3: `zeroConfig: true` no longer turns history on. */
export const ZERO_CONFIG_RULE = {
  row: "F3",
  key: "zeroConfig",
  feature: "history" as FeatureName,
};

/** F9: the six dynamic names under the four definition members. */
export const DYNAMIC_CONTAINERS: readonly string[] = [
  "constraints",
  "resolvers",
  "effects",
  "derive",
];
export const DYNAMIC_METHODS: readonly string[] = [
  "register",
  "assign",
  "unregister",
  "call",
  "isDynamic",
  "listDynamic",
];

/**
 * F5–F7, F9, F10: a member use on a system means that system needs the
 * feature (rule 2); an untraced use adds it everywhere with a TODO (rule 3).
 * `under` marks the F9 shape `system.<container>.<method>`.
 */
export const MEMBER_RULES: ReadonlyArray<{
  row: string;
  member: string;
  feature: FeatureName;
  under?: readonly string[];
}> = [
  { row: "F5", member: "inspect", feature: "inspect" },
  { row: "F6", member: "observe", feature: "observe" },
  { row: "F7", member: "meta", feature: "meta" },
  { row: "F10", member: "getDistributableSnapshot", feature: "distributable" },
  {
    row: "F10",
    member: "watchDistributableSnapshot",
    feature: "distributable",
  },
  ...DYNAMIC_METHODS.map((member) => ({
    row: "F9",
    member,
    feature: "dynamic" as FeatureName,
    under: DYNAMIC_CONTAINERS,
  })),
];

/**
 * F2, F4: reads that returned `null` in 1.35 when the feature was off and
 * throw in 2.0. They never add a feature; an unconfigured read gets a TODO.
 */
export const READ_RULES: ReadonlyArray<{
  row: string;
  member: string;
  feature: FeatureName;
}> = [
  { row: "F2", member: "history", feature: "history" },
  { row: "F2", member: "onHistoryChange", feature: "history" },
  { row: "F4", member: "trace", feature: "trace" },
];

/**
 * F5: every adapter export that reads `system.inspect()` when called,
 * directly or through a helper (`computeInspectState`). Derived from the
 * adapters' source; `migrate-2-inspect-readers.test.ts` fails when an
 * adapter gains one that is not listed here. `arg` is the system argument.
 * - react, vue, svelte, solid: useInspect, useConstraintStatus
 * - svelte: createInspectStore
 * - lit: InspectController, ConstraintStatusController (`new`), and their
 *   factories createInspect, createConstraintStatus (host first)
 */
export const INSPECT_READERS: ReadonlyArray<{ callee: string; arg?: number }> =
  [
    { callee: "useInspect" },
    { callee: "useConstraintStatus" },
    { callee: "createInspectStore" },
    { callee: "InspectController", arg: 1 },
    { callee: "ConstraintStatusController", arg: 1 },
    { callee: "createInspect", arg: 1 },
    { callee: "createConstraintStatus", arg: 1 },
  ];

/**
 * Rule 6 (F17–F20) and F21: calls that need features on the system they
 * attach to. `plugin` calls are traced to the `createSystem` whose
 * `plugins:` reaches them; `system-arg` calls take the system as argument 0.
 * `unless` drops features when the call's options object sets `key: true`
 * literally (the audit ledger needs meta only to redact PII). `arg` is the
 * index of the system argument when it is not 0 (Lit controllers and their
 * factories take the host first); a `system-arg` rule matches `new` too.
 */
export const CONSUMER_RULES: ReadonlyArray<{
  row: string;
  callee: string;
  kind: "plugin" | "system-arg";
  features: readonly FeatureName[];
  unless?: { key: string; features: readonly FeatureName[] };
  arg?: number;
}> = [
  {
    row: "F17",
    callee: "devtoolsPlugin",
    kind: "plugin",
    features: ["inspect"],
  },
  {
    row: "F18",
    callee: "clobberLoopPlugin",
    kind: "plugin",
    features: ["inspect", "meta"],
  },
  {
    row: "F19",
    callee: "clobberAlertPlugin",
    kind: "plugin",
    features: ["meta"],
  },
  {
    row: "F20",
    callee: "createAuditLedger",
    kind: "plugin",
    // observe (its stream), inspect (its when-spec cache), meta (redaction).
    features: ["inspect", "observe", "meta"],
    unless: { key: "capturePII", features: ["meta"] },
  },
  {
    row: "F21",
    callee: "settleWithFakeTimers",
    kind: "system-arg",
    features: ["inspect"],
  },
  {
    row: "F21",
    callee: "createCoverageTracker",
    kind: "system-arg",
    features: ["inspect", "observe"],
  },
  {
    row: "F21",
    callee: "createTestObserver",
    kind: "system-arg",
    features: ["observe"],
  },
  {
    row: "F9",
    callee: "assertDynamic",
    kind: "system-arg",
    features: ["dynamic"],
  },
  {
    row: "F9",
    callee: "assertNotDynamic",
    kind: "system-arg",
    features: ["dynamic"],
  },
  ...INSPECT_READERS.map(({ callee, arg }) => ({
    row: "F5",
    callee,
    kind: "system-arg" as const,
    features: ["inspect"] as FeatureName[],
    ...(arg === undefined ? {} : { arg }),
  })),
];

/** Consumers must be imported from a Directive package. */
export const DIRECTIVE_MODULE = /^@directive-run\//;

/**
 * Rule 4 (F11, F12): definition values wrapped in place.
 * - F11 wraps every entry of a module's `sources:` map in `source()`.
 * - F12 wraps a resolver's `batch:` object in `batch()` only when it sets
 *   `enabled: true` literally; `enabled: false` needs no feature; anything
 *   else gets a TODO.
 */
export const WRAP_RULES = {
  sources: { row: "F11", container: "sources", feature: "source" as const },
  batch: {
    row: "F12",
    container: "resolvers",
    key: "batch",
    feature: "batch" as const,
  },
};

/**
 * Q11 = A: defs from these helpers arrive already wrapped, so the codemod
 * leaves them alone.
 */
export const PREWRAPPED_SOURCE_HELPERS: ReadonlyArray<{
  module: RegExp;
  name: RegExp;
}> = [
  { module: /^@directive-run\/sources(\/.*)?$/, name: /^sourceFrom[A-Z]/ },
  {
    module: /^@directive-run\/query(\/.*)?$/,
    name: /^(createQuery|createListQuery|createSubscription|createInfiniteQuery|withQueries)$/,
  },
];

/**
 * F13 / rule 5: data forms that need `predicates()`. `objectOnly` means
 * the key also has a function form, which needs nothing.
 */
export const DATA_FORM_RULES: ReadonlyArray<{
  row: string;
  container: string;
  key: string;
  what: string;
  objectOnly: boolean;
  /** 1.35 also sends a non-function literal (null, 42, …) down the data path. */
  literal?: boolean;
}> = [
  {
    row: "F13",
    container: "constraints",
    key: "when",
    what: "constraint data `when`",
    objectOnly: true,
  },
  {
    row: "F13",
    container: "effects",
    key: "on",
    what: "effect data `on`",
    objectOnly: false,
  },
  {
    row: "F13",
    container: "events",
    key: "patch",
    what: "event `{ patch }`",
    objectOnly: false,
  },
  {
    row: "F13",
    container: "derive",
    key: "compute",
    what: "derivation data `compute`",
    objectOnly: true,
    literal: true,
  },
];

/**
 * Module definitions: an argument of a `createModule*` imported from
 * `@directive-run/core`, or the `module:`/`modules:` value of a proven
 * factory. A literal with a `schema` key alone proves nothing.
 */
export const MODULE_FACTORY = /^createModule(Factory)?$/;

/** Module definition keys the codemod reads (F11, F12, F13). */
export const MODULE_PARTS: readonly string[] = [
  "sources",
  "resolvers",
  "constraints",
  "effects",
  "events",
  "derive",
];

/** Comments that apply to the next line: a TODO goes above them, not between. */
export const NEXT_LINE_DIRECTIVE =
  /^\/\/\s*(eslint-disable-next-line|prettier-ignore|biome-ignore|@ts-expect-error|@ts-ignore|istanbul ignore next|c8 ignore next|deno-lint-ignore)/;

/** Single-file components the codemod cannot parse: listed as skipped. */
export const SKIPPED_EXTENSIONS: readonly string[] = ["vue", "svelte"];
