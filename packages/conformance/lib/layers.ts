/**
 * Which 2.0 layer each test needs: the highest feature it actually uses.
 *
 * A test uses a feature when the code it runs mentions it: its own body, the
 * hooks and declarations of the describes around it, and every file-level
 * function or constant it reaches. Three kinds of mention count:
 *
 * - a core export it calls, placed by the module that declares it
 *   (`loggingPlugin` lives in plugins/ → L12);
 * - an option key in a definition (`resolvers.<id>.batch` → L7);
 * - a system method or property (`system.history` → L8).
 *
 * Two things are not features:
 *
 * - the vehicle (`VEHICLES`): `createSystem` and `createModule` are how every
 *   runtime test builds a system at all, so they say nothing about what the
 *   test exercises. Namespacing, multiple modules and crossModuleDeps are
 *   still placed, by their option keys (`modules`, `crossModuleDeps` → L1);
 * - nor are the schema builders (`SCAFFOLD`: `t`), which every module
 *   declares its facts with.
 *
 * The file's rule is a default, not a floor. A test that builds a system and
 * shows nothing beyond the vehicle and the scaffold takes its file's rule:
 * a lifecycle test in an L3 file needs only `createSystem` and
 * `system.start()`, and nothing in it says it is not testing L3. Any other
 * feature found places the test by itself; the L0 reads, writes and
 * definitions (`facts`, `derive`, `dispatch`, `init`, …) count as found
 * without raising anything, so an L3 file's "facts proxy reads and writes
 * values" sits at L0. A test that builds no system is placed by its features
 * alone.
 *
 * So a test runs on v2 as soon as the features it exercises exist. Over-approximating is the safe direction:
 * a test placed too high only runs later than it could; a test placed too
 * low fails an engine that is right.
 */

import { relative } from "node:path";
import { type Identifier, Node, type SourceFile, SyntaxKind } from "ts-morph";
import { type StaticTest, isDescribeCall, isTestCall } from "./tests.js";

export const LAYERS = [
  "L0",
  "L1",
  "L2",
  "L3",
  "L4",
  "L5",
  "L6",
  "L7",
  "L8",
  "L9",
  "L10",
  "L11",
  "L12",
  "L13",
] as const;
export type Layer = (typeof LAYERS)[number];

export const layerIndex = (layer: Layer): number => LAYERS.indexOf(layer);

/** Core source path (relative to packages/core/src) → layer. First match wins. */
const MODULE_LAYERS: [RegExp, Layer][] = [
  [/^plugins\/persistence\b/, "L6"],
  [/^plugins\//, "L12"],
  // A Plugin (createRequirementStatusPlugin, createStatusHook) and
  // createSystem with it installed: plugins' L12.
  [/^utils\/(requirement-status|system-with-status)\b/, "L12"],
  [/^(utils\/testing|utils\/migration|adapters\/|adapter-utils)/, "L13"],
  [/^(utils\/history|core\/history)/, "L8"],
  [
    /^core\/(predicate|doctor|rules-diff|predict|replay-under|sweep-under)/,
    "L11",
  ],
  [/^core\/schema-introspection/, "L6"],
  [/^core\/(sources|types\/sources)/, "L5"],
  [/^core\/(clock|timer|errors|plugins|types\/plugins)/, "L3"],
  [/^core\/(constraints|resolvers|requirements)/, "L2"],
  [/^core\/(module|system|engine)/, "L1"],
  [
    /^core\/(facts|derivations|tracking|schema-builders|effects|types\/|types\.ts)/,
    "L0",
  ],
];

/**
 * The vehicle: exports that build a system, which every runtime test needs
 * whatever it tests. Placed at L0 (the ladder's L0 is a system of one
 * module's facts, derivations, basic effects and events); what the test does
 * with the system places it.
 */
export const VEHICLES = new Set(["createSystem", "createModule"]);

/**
 * Not the vehicle, but nothing a test exercises either: the schema builders
 * every module declares its facts with. A test that uses only the vehicle and
 * these has told per-test placement nothing, so its file's rule places it.
 */
const SCAFFOLD = new Set(["t"]);

/** Exports placed by name where their module holds more than one layer. */
const NAME_LAYERS: Record<string, Layer> = {
  // utils/utils.ts holds unrelated helpers; place what tests use by name.
  signSnapshot: "L12",
  verifySnapshotSignature: "L12",
  // The other distributable-snapshot helpers: each takes what
  // `getDistributableSnapshot` (L12) returns, like signSnapshot.
  diffSnapshots: "L12",
  isSignedSnapshot: "L12",
  isSnapshotExpired: "L12",
  validateSnapshot: "L12",
  // The types those helpers take and return (utils/utils.ts, like the
  // helpers): DistributableSnapshotLike is the snapshot shape they accept,
  // SignedSnapshot is what signSnapshot returns, and SnapshotDiff and
  // SnapshotDiffEntry are what diffSnapshots returns.
  DistributableSnapshotLike: "L12",
  SignedSnapshot: "L12",
  SnapshotDiff: "L12",
  SnapshotDiffEntry: "L12",
  // The documented `equalityFn` for `system.watch` (L0); adapter-utils
  // re-exports it for selectors.
  shallowEqual: "L0",
  // /internals helpers, at their lowest-layer caller in packages/core/src:
  // stableStringify keys requirements (core/requirements.ts, L2);
  // isPrototypeSafe guards initialFacts (core/system.ts, L3); hashObject
  // hashes predicates (core/predicate-hash.ts, L11) and distributable
  // snapshots (L12). safeStringify has no core caller: @directive-run/ai, a
  // package built on core, imports it (L13).
  stableStringify: "L2",
  isPrototypeSafe: "L3",
  hashObject: "L11",
  safeStringify: "L13",
  // Declared in index.ts itself: the constants of a resolver's `retry`
  // policy (`retry: { backoff: Backoff.Exponential }`), resolvers' L2.
  Backoff: "L2",
};

/** `chain` is the option-key path, innermost last; `*` matches any one key. */
const OPTION_LAYERS: [string[], Layer, string][] = [
  [["resolvers", "*", "batch"], "L7", "batch resolver"],
  [["effects", "*", "deps"], "L4", "effect deps"],
  [["effects", "*", "on"], "L4", "effect on"],
  [["constraints"], "L2", "constraints"],
  [["resolvers"], "L2", "resolvers"],
  [["plugins"], "L3", "plugins"],
  [["errorBoundary"], "L3", "error boundary"],
  [["sources"], "L5", "sources"],
  [["history"], "L8", "history"],
  [["meta"], "L9", "meta"],
  // `createSystem({ trace: true })` or `{ trace: { maxRuns } }`: the plan's L9
  // (the trace option, like `meta`; the `.trace` member is already L9). Without
  // this a test that only turns tracing on and reads a plugin hook was placed
  // by its module's `deps` alone, at L4.
  [["trace"], "L9", "trace"],
  [["modules"], "L1", "modules"],
  // Module lifecycle hooks, SSR initial facts and the tick interval: the
  // plan's L3 (lifecycle, ssr, clock/timer).
  [["hooks"], "L3", "module hooks"],
  [["initialFacts"], "L3", "initial facts"],
  [["tickMs"], "L3", "tick interval"],
  // The L0 definitions. They never raise a test; they are what per-test
  // placement finds in a test that uses only L0 (see layerTests).
  [["init"], "L0", "init"],
  [["derive"], "L0", "derivations"],
  [["events"], "L0", "events"],
  [["effects"], "L0", "effects"],
  [["crossModuleDeps"], "L1", "crossModuleDeps"],
];

/** Member names, on any receiver. */
const MEMBER_LAYERS: Record<string, Layer> = {
  // L0 reads and writes: found, never raising (see layerTests).
  facts: "L0",
  derive: "L0",
  events: "L0",
  dispatch: "L0",
  read: "L0",
  subscribe: "L0",
  watch: "L0",
  batch: "L0",
  inspect: "L9",
  observe: "L9",
  explain: "L9",
  why: "L9",
  trace: "L9",
  meta: "L9",
  history: "L8",
  goBack: "L8",
  goForward: "L8",
  goTo: "L8",
  hydrate: "L6",
  getSnapshot: "L6",
  restore: "L6",
  refine: "L6",
  transform: "L6",
  brand: "L6",
  getDistributableSnapshot: "L12",
  watchDistributableSnapshot: "L12",
  registerModule: "L10",
  unregisterModule: "L10",
  // B3 of the L9 RFC (owner instruction, 2026-11-15): the store's
  // `registerKeys` is the store half of `registerModule`, so a test that
  // calls it sits with dynamic registration at L10, not with meta at L9.
  registerKeys: "L10",
  // S4 of the L9 RFC: `notify`'s two clobber-loop members are L9's to
  // build; `guardrailBlocked` and `guardrailCoverage` are already built.
  clobberLoopDetected: "L9",
  clobberLoopResolved: "L9",
  // B1 (owner, 2026-11-01): evict comes with the sources' onEvict at L5,
  // not with dynamic() at L10; neither does anything without the other.
  evict: "L5",
  whenReady: "L3",
  stopAsync: "L3",
  destroyAsync: "L3",
  onSettledChange: "L3",
};

/** One feature, named the way the tables above name it. */
export type NamedFeature =
  | { member: string }
  | { option: string }
  | { module: string }
  | { name: string };

/**
 * The layer these tables give one named feature, for a harness that runs
 * outside per-test placement but must skip by the same ladder (the golden
 * files, contracts/lib/golden.ts). Throws on a feature the tables do not
 * place, so a caller never falls back to a guess.
 */
export function layerOfFeature(feature: NamedFeature): Layer {
  let found: Layer | undefined;
  if ("member" in feature) {
    found = Object.hasOwn(MEMBER_LAYERS, feature.member)
      ? MEMBER_LAYERS[feature.member]
      : undefined;
  } else if ("option" in feature) {
    found = OPTION_LAYERS.find(
      ([chain]) => chain.length === 1 && chain[0] === feature.option,
    )?.[1];
  } else if ("module" in feature) {
    found = MODULE_LAYERS.find(([re]) => re.test(feature.module))?.[1];
  } else {
    found = Object.hasOwn(NAME_LAYERS, feature.name)
      ? NAME_LAYERS[feature.name]
      : undefined;
  }
  if (!found) {
    throw new Error(`layers: no layer for ${JSON.stringify(feature)}`);
  }

  return found;
}

/**
 * The layer of one core export, as per-test placement gives it (coreBindings):
 * the vehicle at L0, else by name (NAME_LAYERS), else by the module that
 * declares it (`modulePath`, relative to packages/core/src). undefined when
 * the tables do not place it. The core-next surface gate
 * (contracts/lib/next-surface.ts) accepts a 1.35 export core-next lacks only
 * while this layer is above `current`.
 */
export function layerOfExport(
  name: string,
  modulePath: string,
): Layer | undefined {
  if (VEHICLES.has(name)) {
    return "L0";
  }
  if (Object.hasOwn(NAME_LAYERS, name)) {
    return NAME_LAYERS[name];
  }

  return MODULE_LAYERS.find(([re]) => re.test(modulePath))?.[1];
}

/** Members that are dynamic-definition calls only on a definition registry. */
const REGISTRY_MEMBERS = new Set([
  "register",
  "unregister",
  "assign",
  "call",
  "isDynamic",
  "listDynamic",
]);
const REGISTRIES = new Set([
  "constraints",
  "resolvers",
  "effects",
  "derive",
  "events",
]);

/**
 * Effect controls on the system's effects view (`system.effects.disable(…)`,
 * `.enable`, `.isEnabled`): the plan's L4 (effects: controls). Only on an
 * `effects` receiver, so a test's own `enable` helper raises nothing.
 */
const EFFECT_CONTROLS = new Set(["disable", "enable", "isEnabled"]);

/**
 * Reflection on an engine object (`Object.getOwnPropertyDescriptor(facts,
 * …)`, `Reflect.ownKeys(derive)`): what the facts, derive and events views
 * look like under reflection is the plan's L1 (compiled accessors, read-only
 * and prev views; the "proxies under reflection" scenarios sit at L1).
 */
const REFLECTION_OBJECT = new Set([
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "getPrototypeOf",
  "setPrototypeOf",
  "defineProperty",
  "isExtensible",
  "preventExtensions",
]);

/**
 * The predicate language of the data forms (core/predicate.ts): a constraint
 * `when`, an effect `on` or an event `patch` given as data instead of a
 * function is the plan's L11. The operators place a test wherever the object
 * is built, so a helper that passes `when` through by name still counts.
 */
const PREDICATE_OPERATORS = new Set([
  "$all",
  "$any",
  "$not",
  "$eq",
  "$ne",
  "$gt",
  "$gte",
  "$lt",
  "$lte",
  "$in",
  "$nin",
  "$exists",
  "$between",
  "$contains",
  "$startsWith",
  "$endsWith",
  "$matches",
  "$changed",
  "$ref",
]);

/** `(x as T)`, `x!`, `(x)` → `x`. */
function unwrap(node: Node): Node {
  let current = node;
  while (
    Node.isParenthesizedExpression(current) ||
    Node.isAsExpression(current) ||
    Node.isNonNullExpression(current) ||
    Node.isTypeAssertion(current) ||
    Node.isSatisfiesExpression(current)
  ) {
    current = current.getExpression();
  }

  return current;
}

/**
 * Whether a property's value is an object literal: written there
 * (`batch: { … }`), or named by a shorthand or an identifier whose
 * declaration is one (`const batch = { … }`).
 */
function isObjectValued(node: Node): boolean {
  let value: Node | undefined;
  let decls: Node[] = [];
  if (Node.isPropertyAssignment(node)) {
    value = node.getInitializer();
    value = value ? unwrap(value) : undefined;
    if (value && Node.isIdentifier(value)) {
      decls = value.getSymbol()?.getDeclarations() ?? [];
    }
  } else if (Node.isShorthandPropertyAssignment(node)) {
    // The name node's own symbol is the property; the value's is the variable.
    decls = node.getValueSymbol()?.getDeclarations() ?? [];
  }
  for (const decl of decls) {
    const init = Node.isVariableDeclaration(decl)
      ? decl.getInitializer()
      : undefined;
    if (init) {
      value = unwrap(init);
      break;
    }
  }

  return !!value && Node.isObjectLiteralExpression(value);
}

/**
 * The registry a member call is made on: `system.derive.register(…)`,
 * `(system.derive as Any).register(…)`, or `d.register(…)` after
 * `const d = system.derive as Any`.
 */
function registryOf(receiver: Node): string | undefined {
  const target = unwrap(receiver);
  if (Node.isPropertyAccessExpression(target)) {
    return REGISTRIES.has(target.getName()) ? target.getName() : undefined;
  }
  if (Node.isIdentifier(target)) {
    for (const decl of target.getSymbol()?.getDeclarations() ?? []) {
      const init = Node.isVariableDeclaration(decl)
        ? decl.getInitializer()
        : undefined;
      const value = init ? unwrap(init) : undefined;
      if (
        value &&
        Node.isPropertyAccessExpression(value) &&
        REGISTRIES.has(value.getName())
      ) {
        return value.getName();
      }
    }
  }

  return undefined;
}

export interface Feature {
  name: string;
  layer: Layer;
}

export class UnknownModuleError extends Error {}

/** Core bindings a file imports, statically or by `await import`. */
function coreBindings(
  sf: SourceFile,
  coreSrc: string,
  isCoreFile: (file: string) => boolean,
): Map<string, Feature> {
  const bindings = new Map<string, Feature>();
  const place = (local: string, exported: string, target: SourceFile) => {
    if (!isCoreFile(target.getFilePath())) {
      return;
    }
    if (VEHICLES.has(exported)) {
      bindings.set(local, { name: exported, layer: "L0" });
      return;
    }
    const byName = Object.hasOwn(NAME_LAYERS, exported)
      ? NAME_LAYERS[exported]
      : undefined;
    if (byName) {
      bindings.set(local, { name: exported, layer: byName });
      return;
    }
    const decls = target.getExportedDeclarations().get(exported) ?? [];
    const decl = decls[0];
    if (!decl) {
      return;
    }
    const path = relative(coreSrc, decl.getSourceFile().getFilePath());
    const match = MODULE_LAYERS.find(([re]) => re.test(path));
    if (!match) {
      throw new UnknownModuleError(
        `layers: no layer for ${exported} (declared in ${path}); add it to MODULE_LAYERS or NAME_LAYERS`,
      );
    }
    bindings.set(local, { name: exported, layer: match[1] });
  };

  for (const imp of sf.getImportDeclarations()) {
    const target = imp.getModuleSpecifierSourceFile();
    if (!target || imp.isTypeOnly()) {
      continue;
    }
    for (const named of imp.getNamedImports()) {
      if (named.isTypeOnly()) {
        continue;
      }
      const local = named.getAliasNode()?.getText() ?? named.getName();
      place(local, named.getName(), target);
    }
  }

  // `const { createModule } = await import("../../index.js")`
  for (const decl of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const name = decl.getNameNode();
    const call = decl
      .getInitializer()
      ?.getFirstDescendantByKind(SyntaxKind.CallExpression);
    if (
      !Node.isObjectBindingPattern(name) ||
      !call ||
      call.getExpression().getKind() !== SyntaxKind.ImportKeyword
    ) {
      continue;
    }
    const arg = call.getArguments()[0];
    if (!arg || !Node.isStringLiteral(arg)) {
      continue;
    }
    const target = sf
      .getProject()
      .getSourceFile(
        (p) =>
          p.getFilePath() ===
          resolveSibling(sf.getFilePath(), arg.getLiteralText()),
      );
    if (!target) {
      continue;
    }
    for (const el of name.getElements()) {
      const exported = el.getPropertyNameNode()?.getText() ?? el.getName();
      place(el.getName(), exported, target);
    }
  }

  return bindings;
}

function resolveSibling(from: string, spec: string): string {
  const dir = from.slice(0, from.lastIndexOf("/"));
  const parts = `${dir}/${spec}`.split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") {
      out.pop();
    } else if (p !== ".") {
      out.push(p);
    }
  }

  return out.join("/").replace(/\.js$/, ".ts");
}

/** Option-key path of a property assignment, outermost first. */
function optionChain(node: Node): string[] {
  const chain: string[] = [];
  let current: Node | undefined = node;
  while (current) {
    if (
      Node.isPropertyAssignment(current) ||
      Node.isShorthandPropertyAssignment(current) ||
      Node.isMethodDeclaration(current)
    ) {
      chain.unshift(current.getName().replace(/^["']|["']$/g, ""));
    }
    current = current.getParent();
  }

  return chain;
}

function matchesSuffix(chain: string[], pattern: string[]): boolean {
  if (chain.length < pattern.length) {
    return false;
  }
  const tail = chain.slice(chain.length - pattern.length);

  return pattern.every((p, i) => p === "*" || p === tail[i]);
}

/** Features mentioned anywhere inside `root`. */
function featuresIn(root: Node, bindings: Map<string, Feature>): Feature[] {
  const out: Feature[] = [];
  root.forEachDescendant((node) => {
    if (Node.isIdentifier(node)) {
      const f = bindings.get(node.getText());
      const parent = node.getParent();
      const isMemberName =
        Node.isPropertyAccessExpression(parent) &&
        parent.getNameNode() === node;
      if (f && !isMemberName) {
        out.push({ name: `import ${f.name}`, layer: f.layer });
      }
    } else if (
      Node.isPropertyAssignment(node) ||
      Node.isShorthandPropertyAssignment(node) ||
      Node.isMethodDeclaration(node)
    ) {
      const chain = optionChain(node);
      // A fact, event or derivation may be named like an option.
      if (chain.some((k) => k === "schema" || k === "facts")) {
        return;
      }
      for (const [pattern, layer, label] of OPTION_LAYERS) {
        if (matchesSuffix(chain, pattern)) {
          out.push({ name: `option ${label}`, layer });
        }
      }
      // A data-form derivation: `compute` given a predicate or a template
      // instead of a function (the plan's data forms, L1).
      if (
        matchesSuffix(chain, ["derive", "*", "compute"]) &&
        Node.isPropertyAssignment(node)
      ) {
        const value = node.getInitializer();
        if (
          value &&
          !Node.isArrowFunction(unwrap(value)) &&
          !Node.isFunctionExpression(unwrap(value))
        ) {
          out.push({ name: "option derive data form", layer: "L11" });
        }
      }
      if (chain[chain.length - 1] === "$template") {
        out.push({ name: "option derive data form", layer: "L11" });
      }
      // A data-form predicate: a constraint's `when` or an effect's `on`
      // given as an object or array spec instead of a function
      // (`{ phase: "red" }`), and the predicate operators themselves
      // wherever the object is built (`{ $gte: 30 }`, `{ op: "$eq" }`),
      // since a helper may pass `when` through by name (the plan's data
      // forms, L11). Only a literal counts: `when: options.when ?? fn` or
      // `when: cond ? f : g` is a function the test chose at run time.
      if (
        (matchesSuffix(chain, ["constraints", "*", "when"]) ||
          matchesSuffix(chain, ["effects", "*", "on"])) &&
        Node.isPropertyAssignment(node)
      ) {
        const value = node.getInitializer();
        const spec = value ? unwrap(value) : undefined;
        if (
          spec &&
          (Node.isObjectLiteralExpression(spec) ||
            Node.isArrayLiteralExpression(spec))
        ) {
          out.push({ name: "option predicate data form", layer: "L11" });
        }
      }
      // A resolver's `key` given as a KeySelector, a list of fields
      // (`key: ["id"]`) instead of a function: a data form, evaluated with
      // the others at L11. The L9 RFC's U14 found it: once the flush stopped
      // placing data-forms.test.ts at L13, the KeySelector case fell to L2.
      if (
        matchesSuffix(chain, ["resolvers", "*", "key"]) &&
        Node.isPropertyAssignment(node)
      ) {
        const value = node.getInitializer();
        const spec = value ? unwrap(value) : undefined;
        if (spec && Node.isArrayLiteralExpression(spec)) {
          out.push({ name: "option resolver key data form", layer: "L11" });
        }
      }
      const last = chain[chain.length - 1];
      // A batch resolver's `batch` option, wherever its object is built. A
      // helper that takes the resolver's options as an argument
      // (`build({ batch: { enabled: true } })`) leaves no `resolvers.<id>` in
      // the key path, so the OPTION_LAYERS entry never matches there. The
      // value must be an object (a BatchConfig): a `batch` function or flag on
      // some other API says nothing about resolvers.
      if (last === "batch" && isObjectValued(node)) {
        out.push({ name: "option batch resolver", layer: "L7" });
      }
      if (last !== undefined && PREDICATE_OPERATORS.has(last)) {
        out.push({ name: "option predicate data form", layer: "L11" });
      }
      if (last === "op" && Node.isPropertyAssignment(node)) {
        const value = node.getInitializer();
        const op = value ? unwrap(value) : undefined;
        if (
          op &&
          Node.isStringLiteral(op) &&
          PREDICATE_OPERATORS.has(op.getLiteralText())
        ) {
          out.push({ name: "option predicate data form", layer: "L11" });
        }
      }
      if (matchesSuffix(chain, ["effects", "*", "run"])) {
        const fn = Node.isPropertyAssignment(node)
          ? node.getInitializer()
          : node;
        if (
          fn &&
          (Node.isArrowFunction(fn) ||
            Node.isFunctionExpression(fn) ||
            Node.isMethodDeclaration(fn)) &&
          fn.getParameters().length >= 2
        ) {
          out.push({ name: "option effect prev", layer: "L4" });
        }
      }
    } else if (Node.isPropertyAccessExpression(node)) {
      const name = node.getName();
      // Own keys only: `.constructor` must not find Object.prototype's.
      const layer = Object.hasOwn(MEMBER_LAYERS, name)
        ? MEMBER_LAYERS[name]
        : undefined;
      if (layer) {
        out.push({ name: `member .${name}`, layer });
      }
      const receiver = node.getExpression();
      const registry = REGISTRY_MEMBERS.has(name)
        ? registryOf(receiver)
        : undefined;
      if (registry) {
        out.push({ name: `member .${registry}.${name}`, layer: "L10" });
      }
      if (EFFECT_CONTROLS.has(name) && registryOf(receiver) === "effects") {
        out.push({ name: `member .effects.${name}`, layer: "L4" });
      }
      const on = unwrap(receiver).getText();
      if (
        on === "Reflect" ||
        (on === "Object" && REFLECTION_OBJECT.has(name))
      ) {
        out.push({ name: "reflection", layer: "L1" });
      }
    }
  });

  return out;
}

/** File- and describe-level code a test can reach. */
function reachable(test: StaticTest, sf: SourceFile): Node[] {
  const nodes: Node[] = [];
  // The body is the last function argument: `it(name, { timeout }, fn)` puts
  // it at index 2. Fall back to argument 1 for a body passed by reference.
  const args = test.call.getArguments();
  const fn =
    [...args]
      .reverse()
      .find((a) => Node.isArrowFunction(a) || Node.isFunctionExpression(a)) ??
    args[1];
  if (fn) {
    nodes.push(fn);
  }
  // An `it.each(table)` test runs its table: `table` is reached too.
  const callee = test.call.getExpression();
  if (
    Node.isCallExpression(callee) ||
    Node.isTaggedTemplateExpression(callee)
  ) {
    nodes.push(callee);
  }

  const isBlockStatement = (s: Node) => {
    const call = Node.isExpressionStatement(s) ? s.getExpression() : undefined;

    return (
      !!call &&
      Node.isCallExpression(call) &&
      (isTestCall(call) || isDescribeCall(call))
    );
  };

  // Declarations run when reached, file-level or describe-level alike: a
  // describe-level const that only a sibling test uses (a table of systems
  // with `trace: true`) does not credit this test with what it builds.
  // Hooks and every other statement always run.
  const declarations = new Map<string, Node>();
  const declare = (s: Node): boolean => {
    if (Node.isFunctionDeclaration(s) || Node.isClassDeclaration(s)) {
      const name = s.getName();
      if (name) {
        declarations.set(name, s);
      }

      return true;
    }
    if (Node.isVariableStatement(s)) {
      for (const d of s.getDeclarations()) {
        for (const id of d
          .getNameNode()
          .getDescendantsOfKind(SyntaxKind.Identifier)) {
          declarations.set(id.getText(), s);
        }
        if (Node.isIdentifier(d.getNameNode())) {
          declarations.set(d.getName(), s);
        }
      }

      return true;
    }

    return false;
  };

  // File level first, then each enclosing describe outermost first, so the
  // innermost declaration of a name is the one a test reaches.
  for (const s of sf.getStatements()) {
    if (Node.isImportDeclaration(s) || isBlockStatement(s)) {
      continue;
    }
    if (!declare(s)) {
      nodes.push(s);
    }
  }
  for (const describe of test.describes) {
    const body = describe.getArguments()[1];
    if (
      body &&
      (Node.isArrowFunction(body) || Node.isFunctionExpression(body))
    ) {
      const block = body.getBody();
      if (Node.isBlock(block)) {
        for (const s of block.getStatements()) {
          if (!isBlockStatement(s) && !declare(s)) {
            nodes.push(s);
          }
        }
      }
    }
  }

  const included = new Set<Node>(nodes);
  const queue = [...nodes];
  while (queue.length > 0) {
    const node = queue.pop() as Node;
    for (const id of node.getDescendantsOfKind(
      SyntaxKind.Identifier,
    ) as Identifier[]) {
      const decl = declarations.get(id.getText());
      if (decl && !included.has(decl)) {
        included.add(decl);
        queue.push(decl);
      }
    }
  }

  return [...included];
}

/** Whether `test` can reach any of the file-level `names` (lib/census.ts). */
export function reachesAny(
  test: StaticTest,
  sf: SourceFile,
  names: Set<string>,
): boolean {
  return reachable(test, sf).some(
    (node) =>
      (Node.isIdentifier(node) && names.has(node.getText())) ||
      node
        .getDescendantsOfKind(SyntaxKind.Identifier)
        .some((id) => names.has(id.getText())),
  );
}

export interface TestLayer {
  layer: Layer;
  /** The features that set the layer. */
  by: string[];
  /** Features above the layer that this file's rule pulls down into it. */
  pulledDown?: string[];
  /** Pinned files only: every feature that lifts the test above its rule. */
  above?: string[];
  dynamic?: true;
}

export interface FileRule {
  rule: Layer;
  /** Correctness file: no test may sit above `rule` except via `allowAbove`. */
  pin?: boolean;
  /** Features used only to observe; they do not raise a test above `rule`. */
  instruments?: string[];
  /** Features that may raise a pinned test above `rule`, with the reason. */
  allowAbove?: Record<string, string>;
}

export function layerTests(
  sf: SourceFile,
  tests: StaticTest[],
  rule: FileRule,
  coreSrc: string,
  isCoreFile: (file: string) => boolean,
): Record<string, TestLayer> {
  const bindings = coreBindings(sf, coreSrc, isCoreFile);
  const out: Record<string, TestLayer> = {};
  const ruleIndex = layerIndex(rule.rule);
  const instruments = new Set(rule.instruments ?? []);

  for (const test of tests) {
    const features = reachable(test, sf).flatMap((n) =>
      featuresIn(n, bindings),
    );
    const unique = new Map<string, Feature>();
    for (const f of features) {
      unique.set(f.name, f);
    }
    const all = [...unique.values()];
    const raising = all.filter((f) => !instruments.has(f.name));
    const pulled = all
      .filter((f) => instruments.has(f.name) && layerIndex(f.layer) > ruleIndex)
      .map((f) => `${f.name} (${f.layer})`)
      .sort();
    const featureTop = raising.reduce(
      (max, f) => Math.max(max, layerIndex(f.layer)),
      0,
    );
    // The file's rule is a default, not a floor: it places a test that
    // builds a system and uses nothing else we can see (header).
    const isVehicle = (f: Feature) =>
      VEHICLES.has(f.name.replace(/^import /, ""));
    const isScaffold = (f: Feature) =>
      isVehicle(f) || SCAFFOLD.has(f.name.replace(/^import /, ""));
    const floor =
      all.some(isVehicle) && !raising.some((f) => !isScaffold(f))
        ? ruleIndex
        : 0;
    const top = Math.max(featureTop, floor);
    const layer = LAYERS[top] as Layer;
    const entry: TestLayer = {
      layer,
      by:
        floor > featureTop
          ? [`rule ${rule.rule}`]
          : raising
              .filter((f) => f.layer === layer)
              .map((f) => f.name)
              .sort(),
    };
    if (pulled.length > 0) {
      entry.pulledDown = pulled;
    }
    const above = raising
      .filter((f) => layerIndex(f.layer) > ruleIndex)
      .map((f) => f.name)
      .sort();
    if (rule.pin && above.length > 0) {
      entry.above = above;
    }
    if (test.dynamic) {
      entry.dynamic = true;
    }
    out[test.key] = entry;
  }

  return out;
}
