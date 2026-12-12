/**
 * The assertions of a v2/tests file, in a form that can be compared with the
 * port it was generated from (conformance option A, RFC B5 §3.2).
 *
 * This is the harness's own inverse of what 2.0 changes in a system's
 * options. It is written from the 2.0 feature list, not from the codemod in
 * packages/cli/src/lib/migrate-2, and the codemod never runs here: the check
 * compares what is committed under v2/tests with the port under tests/.
 *
 * Only the subject of `expect(...)` is normalised, and only in these ways:
 *
 * - a `// TODO(directive-2): …` or `/* TODO(directive-2): … *\/` comment is
 *   dropped;
 * - a call to a 2.0 feature factory, imported in that file from
 *   `@directive-run/core/<feature>` under the feature's own name (aliased or
 *   not), is read back as its 1.35 option value, and only as the value of
 *   the option it belongs to:
 *   - `history: history()` / `trace: trace()` → `history: true` /
 *     `trace: true`; with one argument, `history: history(x)` → `history: x`;
 *   - `batch: batch(x)` → `batch: x`, and `name: source(x)` inside a
 *     `sources: { … }` object → `name: x`;
 *   - `predicates: predicates()`, `inspect: inspect()`, `observe: observe()`,
 *     `meta: meta()`, `dynamic: dynamic()`, `distributable: distributable()`
 *     (built into 1.35) → the property is removed;
 * - the subject is compared token by token, so whitespace and a trailing
 *   comma left by a removed property do not count.
 *
 * Everything after the subject (`.not`, the matcher, its expected value) is
 * compared verbatim, as are `assert*` calls and `expect.<x>(…)` calls. So the
 * normaliser cannot excuse a changed matcher, a changed expected value or a
 * dropped assertion: those sit outside what it touches, and assertions are
 * counted per test.
 */

import {
  type CallExpression,
  Node,
  Project,
  type SourceFile,
  SyntaxKind,
  ts,
} from "ts-morph";
import {
  type StaticTest,
  isDescribeCall,
  isTestCall,
  staticTests,
} from "./tests.js";

/** How 1.35 spelled what a 2.0 feature factory replaces. */
type FeatureKind = "option" | "wrap" | "builtin";

/**
 * 2.0's feature entries (RFC B5 §1): `@directive-run/core/<name>` exports a
 * factory named `<name>`.
 */
export const V2_FEATURES: Readonly<Record<string, FeatureKind>> = {
  // A 1.35 option whose `true` (or object) turned the feature on.
  history: "option",
  trace: "option",
  // A 1.35 plain value the 2.0 factory wraps.
  batch: "wrap",
  source: "wrap",
  // Built into every 1.35 system.
  predicates: "builtin",
  inspect: "builtin",
  observe: "builtin",
  meta: "builtin",
  dynamic: "builtin",
  distributable: "builtin",
};

export function featureSpecifier(feature: string): string {
  return `@directive-run/core/${feature}`;
}

const TODO_COMMENT = /^\/[/*]\s*TODO\(directive-2\):/;

/** The feature whose entry `spec` is, if any. */
export function featureOf(spec: string): string | undefined {
  return Object.keys(V2_FEATURES).find((f) => featureSpecifier(f) === spec);
}

/**
 * `const { f } = await import("@directive-run/core/f")` (or `{ f: alias }`)
 * at the top of a file: the form a production test, which loads core after
 * mocking its dev flag, imports a feature factory in. Returns local name →
 * feature, and every other dynamic import of a feature entry as a problem.
 */
export function dynamicFeatureImports(sf: SourceFile): {
  bindings: Map<string, string>;
  problems: string[];
} {
  const bindings = new Map<string, string>();
  const problems: string[] = [];
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (call.getExpression().getKind() !== SyntaxKind.ImportKeyword) {
      continue;
    }
    const arg = call.getArguments()[0];
    const feature =
      arg && Node.isStringLiteral(arg)
        ? featureOf(arg.getLiteralText())
        : undefined;
    if (!feature) {
      continue;
    }
    const awaited = call.getParent();
    const decl = awaited?.getParent();
    const pattern =
      Node.isAwaitExpression(awaited) && Node.isVariableDeclaration(decl)
        ? decl.getNameNode()
        : undefined;
    const statement = decl?.getParent()?.getParent();
    const elements = Node.isObjectBindingPattern(pattern)
      ? pattern.getElements()
      : [];
    const element = elements[0];
    const imported =
      element?.getPropertyNameNode()?.getText() ?? element?.getName();
    if (
      elements.length !== 1 ||
      !element ||
      element.getDotDotDotToken() ||
      element.getInitializer() ||
      imported !== feature ||
      !Node.isVariableStatement(statement) ||
      statement.getParent() !== sf
    ) {
      problems.push(
        `\`${call.getParent()?.getParent()?.getText() ?? call.getText()}\` is not \`const { ${feature} } = await import("${featureSpecifier(feature)}")\` at the top level`,
      );
      continue;
    }
    bindings.set(element.getName(), feature);
  }

  return { bindings, problems };
}

/** Local name → feature, for imports of a feature's own factory. */
export function featureBindings(sf: SourceFile): Map<string, string> {
  const out = new Map(dynamicFeatureImports(sf).bindings);
  for (const imp of sf.getImportDeclarations()) {
    if (imp.isTypeOnly()) {
      continue;
    }
    const feature = featureOf(imp.getModuleSpecifierValue());
    if (!feature) {
      continue;
    }
    for (const n of imp.getNamedImports()) {
      if (!n.isTypeOnly() && n.getName() === feature) {
        out.set(n.getAliasNode()?.getText() ?? feature, feature);
      }
    }
  }

  return out;
}

function propertyName(node: Node): string | undefined {
  if (!Node.isPropertyAssignment(node)) {
    return undefined;
  }
  const name = node.getNameNode();
  if (Node.isIdentifier(name)) {
    return name.getText();
  }
  if (
    Node.isStringLiteral(name) ||
    Node.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.getLiteralText();
  }

  return undefined;
}

interface Edit {
  pos: number;
  end: number;
  text: string;
}

/** The edit that reads one feature call back as its 1.35 value, if any. */
function featureEdit(
  call: CallExpression,
  bindings: Map<string, string>,
): Edit[] {
  const callee = call.getExpression();
  if (!Node.isIdentifier(callee)) {
    return [];
  }
  const feature = bindings.get(callee.getText());
  if (!feature) {
    return [];
  }
  const prop = call.getParent();
  if (!prop || !Node.isPropertyAssignment(prop)) {
    return [];
  }
  if (prop.getInitializer() !== call) {
    return [];
  }
  const key = propertyName(prop);
  const args = call.getArguments();
  const kind = V2_FEATURES[feature];
  const unwrap = (): Edit[] => {
    const arg = args[0] as Node;

    return [
      { pos: call.getStart(), end: arg.getStart(), text: "" },
      { pos: arg.getEnd(), end: call.getEnd(), text: "" },
    ];
  };
  if (kind === "option" && key === feature) {
    if (args.length === 0) {
      return [{ pos: call.getStart(), end: call.getEnd(), text: "true" }];
    }

    return args.length === 1 ? unwrap() : [];
  }
  if (kind === "wrap" && args.length === 1) {
    if (feature === "batch" && key === "batch") {
      return unwrap();
    }
    const holder = prop.getParent()?.getParent();
    if (feature === "source" && holder && propertyName(holder) === "sources") {
      return unwrap();
    }

    return [];
  }
  if (kind === "builtin" && key === feature && args.length === 0) {
    const next = prop.getNextSibling();
    const end =
      next?.getKind() === SyntaxKind.CommaToken ? next.getEnd() : prop.getEnd();

    return [{ pos: prop.getStart(), end, text: "" }];
  }

  return [];
}

/** Apply non-overlapping edits; an edit inside an earlier one is dropped. */
function applyEdits(text: string, offset: number, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => a.pos - b.pos || b.end - a.end);
  let out = "";
  let at = offset;
  for (const e of sorted) {
    if (e.pos < at) {
      continue;
    }
    out += text.slice(at - offset, e.pos - offset) + e.text;
    at = e.end;
  }

  return out + text.slice(at - offset);
}

const scratch = new Project({ useInMemoryFileSystem: true });

/** The comments in a run of trivia, but TODO(directive-2) ones. */
function comments(trivia: string): string[] {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    trivia,
  );
  const out: string[] = [];
  for (
    let kind = scanner.scan();
    kind !== SyntaxKind.EndOfFileToken;
    kind = scanner.scan()
  ) {
    if (
      kind === SyntaxKind.SingleLineCommentTrivia ||
      kind === SyntaxKind.MultiLineCommentTrivia
    ) {
      const comment = scanner.getTokenText();
      if (!TODO_COMMENT.test(comment)) {
        out.push(normalise(comment));
      }
    }
  }

  return out;
}

/**
 * The subject's tokens joined by single spaces: whitespace, TODO(directive-2)
 * comments and trailing commas do not count; every other comment does.
 */
function tokens(subject: string): string {
  const sf = scratch.createSourceFile("/subject.ts", `__subject(${subject});`, {
    overwrite: true,
  });
  const compiler = sf.compilerNode;
  const text = compiler.getFullText();
  const call = (compiler.statements[0] as ts.ExpressionStatement).expression;
  const out: string[] = [];
  const visit = (node: ts.Node, parent?: ts.Node) => {
    const children = node.getChildren(compiler);
    if (children.length > 0) {
      for (const child of children) {
        visit(child, node);
      }

      return;
    }
    out.push(...comments(text.slice(node.pos, node.getStart(compiler))));
    const trailingComma =
      node.kind === SyntaxKind.CommaToken &&
      parent?.kind === SyntaxKind.SyntaxList &&
      parent.getChildren(compiler).at(-1) === node;
    const own = node.getText(compiler);
    if (!trailingComma && own !== "") {
      out.push(own);
    }
  };
  visit(call);

  // `__subject`, `(` … `)`: keep what lies between.
  return out.slice(2, -1).join(" ");
}

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The root of an assertion chain: `expect(a).not.toBe(b)` → `expect(a)`. */
function rootCall(node: Node): CallExpression | undefined {
  let current: Node = node;
  let last: CallExpression | undefined;
  for (;;) {
    if (Node.isCallExpression(current)) {
      last = current;
      current = current.getExpression();
    } else if (
      Node.isPropertyAccessExpression(current) ||
      Node.isAwaitExpression(current)
    ) {
      current = current.getExpression();
    } else if (Node.isIdentifier(current)) {
      return last?.getExpression() === current ? last : undefined;
    } else {
      return undefined;
    }
  }
}

/**
 * One comparable key per outermost assertion. For `expect(subject)…` the
 * subject is normalised as described above and the rest kept verbatim
 * (whitespace collapsed); any other assertion is kept verbatim.
 */
export function assertionKey(
  call: CallExpression,
  bindings: Map<string, string>,
): string {
  const root = rootCall(call);
  if (!root || root.getExpression().getText() !== "expect") {
    return normalise(call.getText());
  }
  const full = call.getSourceFile().getFullText();
  const open = root.getFirstChildByKindOrThrow(SyntaxKind.OpenParenToken);
  const close = root.getLastChildByKindOrThrow(SyntaxKind.CloseParenToken);
  const from = open.getEnd();
  const to = close.getStart();
  const edits = root
    .getArguments()
    .flatMap((arg) => [
      ...(Node.isCallExpression(arg) ? [arg] : []),
      ...arg.getDescendantsOfKind(SyntaxKind.CallExpression),
    ])
    .flatMap((c) => featureEdit(c, bindings));
  const subject = applyEdits(full.slice(from, to), from, edits);

  return `${normalise(full.slice(call.getStart(), from))}⟨${tokens(subject)}⟩${normalise(full.slice(to, call.getEnd()))}`;
}

/** The root identifier of a call chain, as lib/check.ts reads it. */
function chainRoot(node: Node): string | undefined {
  let current: Node = node;
  for (;;) {
    if (
      Node.isCallExpression(current) ||
      Node.isPropertyAccessExpression(current) ||
      Node.isAwaitExpression(current)
    ) {
      current = current.getExpression();
    } else if (Node.isIdentifier(current)) {
      return current.getText();
    } else {
      return undefined;
    }
  }
}

/** Outermost assertion calls, the same set lib/check.ts `assertions` reads. */
export function assertionCalls(sf: SourceFile): CallExpression[] {
  const out: CallExpression[] = [];
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const root = chainRoot(call);
    if (root !== "expect" && !root?.startsWith("assert")) {
      continue;
    }
    const parent = call.getParent();
    const isInner =
      (Node.isPropertyAccessExpression(parent) ||
        Node.isCallExpression(parent)) &&
      chainRoot(parent) === root &&
      !(Node.isCallExpression(parent) && parent.getArguments().includes(call));
    if (!isInner) {
      out.push(call);
    }
  }

  return out;
}

/** Source text compared as written: whitespace and TODO(directive-2) comments aside. */
function plain(text: string): string {
  return normalise(
    text.replace(
      /\/\/\s*TODO\(directive-2\):[^\n]*|\/\*\s*TODO\(directive-2\):[\s\S]*?\*\//g,
      "",
    ),
  );
}

/**
 * How a test or suite call is registered: its root and every modifier on
 * the way with its arguments as written (`skipIf`/`runIf` conditions, the
 * `.each` table), then any argument besides the title and the body (an
 * options object, a timeout). `it`, `it.skip`, `it.skipIf(c)`,
 * `test.concurrent.each([1, 2])`, `describe.only`, `it with { skip: true }`:
 * a codemod that adds or edits options or an `.each` table changes the test.
 */
function callShape(call: CallExpression): string {
  const parts: string[] = [];
  const options = call
    .getArguments()
    .slice(1)
    .filter((a) => !Node.isArrowFunction(a) && !Node.isFunctionExpression(a))
    .map((a) => plain(a.getText()));
  let current: Node = call.getExpression();
  for (;;) {
    if (Node.isPropertyAccessExpression(current)) {
      parts.unshift(`.${current.getName()}`);
      current = current.getExpression();
    } else if (Node.isCallExpression(current)) {
      parts.unshift(
        `(${plain(
          current
            .getArguments()
            .map((a) => a.getText())
            .join(", "),
        )})`,
      );
      current = current.getExpression();
    } else if (Node.isTaggedTemplateExpression(current)) {
      parts.unshift(`\`${plain(current.getTemplate().getText())}\``);
      current = current.getTag();
    } else {
      parts.unshift(Node.isIdentifier(current) ? current.getText() : "?");
      const shape = parts.join("");

      return options.length > 0 ? `${shape} with ${options.join(", ")}` : shape;
    }
  }
}

/** The function arguments of every test and suite call: their bodies. */
function blockBodies(sf: SourceFile): Set<Node> {
  const out = new Set<Node>();
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (isTestCall(call) || isDescribeCall(call)) {
      for (const arg of call.getArguments()) {
        if (Node.isArrowFunction(arg) || Node.isFunctionExpression(arg)) {
          out.add(arg);
        }
      }
    }
  }

  return out;
}

const SHORT_CIRCUIT = new Set<SyntaxKind>([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** A function's place: what calls it, or the name it is bound to. */
function functionStep(fn: Node): string {
  const parent = fn.getParent();
  if (
    Node.isFunctionDeclaration(fn) ||
    Node.isMethodDeclaration(fn) ||
    Node.isGetAccessorDeclaration(fn) ||
    Node.isSetAccessorDeclaration(fn)
  ) {
    return `function ${fn.getName() ?? ""}`;
  }
  if (Node.isCallExpression(parent)) {
    const at = parent.getArguments().indexOf(fn);
    const callee = parent.getExpression();
    const name = Node.isPropertyAccessExpression(callee)
      ? `.${callee.getName()}`
      : Node.isIdentifier(callee)
        ? callee.getText()
        : "(…)";

    return at < 0 ? "function (called)" : `function arg ${at} of ${name}`;
  }
  if (Node.isPropertyAssignment(parent) || Node.isVariableDeclaration(parent)) {
    return `function ${parent.getName()}`;
  }

  return "function";
}

/** One control-flow step: how `parent` decides whether `child` runs. */
function flowStep(
  parent: Node,
  child: Node,
  bodies: Set<Node>,
): string | undefined {
  if (Node.isIfStatement(parent)) {
    const cond = plain(parent.getExpression().getText());
    if (child === parent.getThenStatement()) {
      return `if (${cond}) then`;
    }

    return child === parent.getElseStatement()
      ? `if (${cond}) else`
      : "if-condition";
  }
  if (Node.isConditionalExpression(parent)) {
    const cond = plain(parent.getCondition().getText());
    if (child === parent.getWhenTrue()) {
      return `(${cond}) ? then`;
    }

    return child === parent.getWhenFalse() ? `(${cond}) ? else` : "?-condition";
  }
  if (
    Node.isBinaryExpression(parent) &&
    SHORT_CIRCUIT.has(parent.getOperatorToken().getKind())
  ) {
    const op = parent.getOperatorToken().getText();

    return child === parent.getRight()
      ? `(${plain(parent.getLeft().getText())}) ${op} right`
      : `${op} left`;
  }
  if (
    Node.isForStatement(parent) ||
    Node.isForOfStatement(parent) ||
    Node.isForInStatement(parent) ||
    Node.isWhileStatement(parent) ||
    Node.isDoStatement(parent)
  ) {
    const body = parent.getStatement();
    const header = Node.isDoStatement(parent)
      ? `do … while (${plain(parent.getExpression().getText())})`
      : plain(
          parent
            .getText()
            .slice(0, body.getStart() - parent.getStart())
            .trim(),
        );

    return child === body ? `loop ${header}` : `loop-header ${header}`;
  }
  if (Node.isTryStatement(parent)) {
    if (child === parent.getTryBlock()) {
      return "try";
    }

    return child === parent.getFinallyBlock() ? "finally" : "catch";
  }
  if (Node.isCaseClause(parent)) {
    return `case (${plain(parent.getExpression().getText())})`;
  }
  if (Node.isDefaultClause(parent)) {
    return "default";
  }
  if (
    (Node.isArrowFunction(parent) ||
      Node.isFunctionExpression(parent) ||
      Node.isFunctionDeclaration(parent) ||
      Node.isMethodDeclaration(parent) ||
      Node.isGetAccessorDeclaration(parent) ||
      Node.isSetAccessorDeclaration(parent) ||
      Node.isConstructorDeclaration(parent)) &&
    !bodies.has(parent)
  ) {
    return functionStep(parent);
  }

  return undefined;
}

/**
 * Where a node runs, from the file down: each branch, short circuit, loop,
 * try/catch/finally, switch case and function between the file and the
 * node, except a test's or suite's own body (its key and shape say that).
 * Conditions and loop headers are kept as written.
 */
function flowOf(node: Node, bodies: Set<Node>): string {
  const steps: string[] = [];
  let child = node;
  for (
    let parent = node.getParent();
    parent !== undefined;
    child = parent, parent = parent.getParent()
  ) {
    const step = flowStep(parent, child, bodies);
    if (step !== undefined) {
      steps.unshift(step);
    }
  }

  return steps.join(" / ");
}

/**
 * A test as the check compares it: its name, how it and its suites are
 * registered (`⟦describe > it.skip⟧`) and where its call runs (`{if (x)
 * then}`), so a test the codemod skipped, focused or put behind a
 * condition is a changed test.
 */
function testIdentity(test: StaticTest, bodies: Set<Node>): string {
  const shape = [...test.describes, test.call].map(callShape).join(" > ");

  return `${test.key} ⟦${shape}⟧ {${flowOf(test.call, bodies)}}`;
}

/**
 * Every assertion of a file, keyed by the test it sits in (`(file)` outside
 * any test, with the test's shape and place as in `testNames`) and by its
 * own place from the file down (`flowOf`), so an assertion moved to another
 * test, put behind a condition, a loop, a catch or a function, or left in a
 * test the codemod skipped counts as changed.
 */
export function assertionsByTest(sf: SourceFile): string[] {
  const bindings = featureBindings(sf);
  const bodies = blockBodies(sf);
  const tests = new Map<Node, string>(
    staticTests(sf).map((t) => [t.call, testIdentity(t, bodies)]),
  );
  const owner = (call: CallExpression) =>
    call
      .getAncestors()
      .map((a) => tests.get(a))
      .find((k) => k !== undefined) ?? "(file)";

  return assertionCalls(sf)
    .map(
      (c) =>
        `${owner(c)} :: {${flowOf(c, bodies)}} ${assertionKey(c, bindings)}`,
    )
    .sort();
}

/**
 * The tests of a file: the name vitest reports, plus how each is registered
 * (modifiers on it and its suites) and where its call runs.
 */
export function testNames(sf: SourceFile): string[] {
  const bodies = blockBodies(sf);

  return staticTests(sf)
    .map((t) => testIdentity(t, bodies))
    .sort();
}
