import { join } from "node:path";
import { Node, Project, SyntaxKind } from "ts-morph";
import { describe, expect, it } from "vitest";
import {
  ADAPTER_FACTORIES,
  OPTION_RULES,
  ZERO_CONFIG_RULE,
} from "../src/lib/migrate-2/rules.js";

/**
 * F14's list of adapter calls that forward options into createSystem is
 * derived from the adapters' source, as F5's inspect readers are: a
 * parameter forwards options when its value (through locals, `this.x`
 * fields set in the constructor, and calls to other declarations in the
 * same file) reaches createSystem whole, through a spread, or at an option
 * key the codemod rewrites (history, trace, zeroConfig). A parameter that
 * reaches only `module:` or `plugins:` is not an options argument. Every
 * export with such a parameter must be in ADAPTER_FACTORIES, with `args`
 * the indexes of those parameters.
 */
const PACKAGES = join(__dirname, "..", "..");
const ADAPTERS = [
  "react/src/index.tsx",
  "vue/src/index.ts",
  "svelte/src/index.ts",
  "solid/src/index.ts",
  "lit/src/index.ts",
];
const OPTION_KEYS = new Set([
  ...OPTION_RULES.map((r) => r.key),
  ZERO_CONFIG_RULE.key,
  "*",
]);
const MODULE_KEYS = new Set(["module", "modules"]);

/**
 * Other packages' system factories an adapter calls: react's
 * useQuerySystem hands its config to @directive-run/query's
 * createQuerySystem, which forwards history and trace to createSystem.
 */
const SINKS = ["query/src/create-query-system.ts"];

/**
 * Class methods that forward their own options into createSystem. The
 * codemod matches calls by the imported name, so it cannot see these
 * (`hydration.createSystem(mod, { history: true })`). Follow-up.
 */
const METHODS_NOT_COVERED = new Set(["HydrationController.createSystem"]);

/** Parameter index -> createSystem option key -> reached as-is (not through a call's result). */
type Reach = Map<number, Map<string, boolean>>;
type Deps = Map<number, boolean>;

interface Unit {
  name: string;
  node: Node;
  params: Node[];
  reach: Reach;
}

function strip(e: Node): Node {
  let cur = e;
  for (;;) {
    if (
      Node.isAsExpression(cur) ||
      Node.isParenthesizedExpression(cur) ||
      Node.isSatisfiesExpression(cur) ||
      Node.isNonNullExpression(cur)
    )
      cur = cur.getExpression();
    else return cur;
  }
}

function bindNames(name: Node): string[] {
  if (Node.isIdentifier(name)) return [name.getText()];
  return name
    .getDescendantsOfKind(SyntaxKind.BindingElement)
    .map((b) => b.getNameNode())
    .filter(Node.isIdentifier)
    .map((n) => n.getText());
}

function forwarders(
  path: string,
  sinks: Map<string, Reach> = new Map(),
): {
  calls: Map<string, { args: number[]; orModule: number[] }>;
  methods: Set<string>;
  reach: Map<string, Reach>;
} {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  const file = project.addSourceFileAtPath(path);
  const units = new Map<string, Unit>();
  const add = (name: string, node: Node, params: Node[]) =>
    units.set(name, { name, node, params, reach: new Map() });
  for (const fn of file.getFunctions()) {
    const name = fn.getName();
    if (name && fn.hasBody()) add(name, fn, fn.getParameters());
  }
  for (const v of file.getVariableDeclarations()) {
    const init = v.getInitializer();
    if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)))
      add(v.getName(), init, init.getParameters());
  }
  for (const cls of file.getClasses()) {
    const name = cls.getName();
    if (!name) continue;
    add(name, cls, cls.getConstructors()[0]?.getParameters() ?? []);
    for (const m of cls.getMethods())
      if (m.hasBody()) add(`${name}.${m.getName()}`, m, m.getParameters());
  }

  const step = (unit: Unit): boolean => {
    // Which parameters each local name (or `this.x`) carries, and whether
    // it carries one as-is (true) or only something computed from it.
    const tainted = new Map<string, Deps>();
    unit.params.forEach((p, i) => {
      for (const n of bindNames((p as any).getNameNode()))
        tainted.set(n, new Map([[i, true]]));
    });
    const merge = (into: Deps, i: number, direct: boolean): boolean => {
      const had = into.get(i);
      if (had === true || had === direct) return false;
      into.set(i, direct);
      return true;
    };
    const depsOf = (e: Node | undefined): Deps => {
      const out: Deps = new Map();
      const visit = (n: Node, direct: boolean) => {
        if (Node.isCallExpression(n) || Node.isNewExpression(n)) {
          for (const a of n.getArguments()) visit(a, false);
          return;
        }
        let key: string | undefined;
        if (
          Node.isPropertyAccessExpression(n) &&
          n.getExpression().getKind() === SyntaxKind.ThisKeyword
        )
          key = `this.${n.getName()}`;
        else if (Node.isIdentifier(n)) {
          const parent = n.getParent();
          const isName =
            (Node.isPropertyAccessExpression(parent) ||
              Node.isPropertyAssignment(parent)) &&
            parent.getNameNode() === n;
          if (!isName) key = n.getText();
        }
        for (const [i, d] of (key && tainted.get(key)) ?? [])
          merge(out, i, direct && d);
        n.forEachChild((c) => visit(c, direct));
      };
      if (e) visit(e, true);
      return out;
    };
    const taint = (key: string, deps: Deps): boolean => {
      const cur = tainted.get(key) ?? new Map();
      tainted.set(key, cur);
      let grew = false;
      for (const [i, d] of deps) if (merge(cur, i, d)) grew = true;
      return grew;
    };
    // The class body (constructor and methods) is one unit for fields.
    const scope = Node.isMethodDeclaration(unit.node)
      ? unit.node.getParentOrThrow()
      : unit.node;
    for (let grew = true; grew; ) {
      grew = false;
      for (const v of scope.getDescendantsOfKind(
        SyntaxKind.VariableDeclaration,
      )) {
        const deps = depsOf(v.getInitializer());
        for (const n of bindNames(v.getNameNode()))
          if (taint(n, deps)) grew = true;
      }
      for (const b of scope.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
        if (b.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
        const left = b.getLeft();
        const key = Node.isPropertyAccessExpression(left)
          ? left.getExpression().getKind() === SyntaxKind.ThisKeyword
            ? `this.${left.getName()}`
            : undefined
          : Node.isIdentifier(left)
            ? left.getText()
            : undefined;
        if (key && taint(key, depsOf(b.getRight()))) grew = true;
      }
    }

    let changed = false;
    const reach = (deps: Deps, key: string, direct = true) => {
      for (const [i, d] of deps) {
        const keys = unit.reach.get(i) ?? new Map<string, boolean>();
        unit.reach.set(i, keys);
        const had = keys.get(key);
        if (had === true || had === (direct && d)) continue;
        keys.set(key, direct && d);
        changed = true;
      }
    };
    const locals = new Map<string, Node>();
    for (const v of unit.node.getDescendantsOfKind(
      SyntaxKind.VariableDeclaration,
    )) {
      const init = v.getInitializer();
      if (init && Node.isIdentifier(v.getNameNode()))
        locals.set(v.getName(), init);
    }
    const calls = [
      ...unit.node.getDescendantsOfKind(SyntaxKind.CallExpression),
      ...unit.node.getDescendantsOfKind(SyntaxKind.NewExpression),
    ];
    for (const call of calls) {
      const callee = call.getExpression();
      if (!Node.isIdentifier(callee)) continue;
      const id = callee.getText();
      const args = call.getArguments();
      if (id === "createSystem") {
        let arg = args[0] ? strip(args[0]) : undefined;
        if (arg && Node.isIdentifier(arg) && locals.has(arg.getText()))
          arg = strip(locals.get(arg.getText())!);
        if (arg && Node.isObjectLiteralExpression(arg)) {
          for (const p of arg.getProperties()) {
            if (Node.isSpreadAssignment(p))
              reach(depsOf(p.getExpression()), "*");
            else if (Node.isShorthandPropertyAssignment(p))
              reach(depsOf(p.getNameNode()), p.getName());
            else if (Node.isPropertyAssignment(p))
              reach(depsOf(p.getInitializer()), p.getName());
          }
        } else {
          reach(depsOf(arg), "*");
        }
        continue;
      }
      const target = units.get(id)?.reach ?? sinks.get(id);
      if (!target || target === unit.reach) continue;
      args.forEach((a, j) => {
        const deps = depsOf(a);
        for (const [key, direct] of target.get(j) ?? [])
          reach(deps, key, direct);
      });
    }
    return changed;
  };

  for (let grew = true; grew; ) {
    grew = false;
    for (const unit of units.values()) if (step(unit)) grew = true;
  }

  const optionArgs = (unit: Unit) =>
    [...unit.reach]
      .filter(([, keys]) => [...keys.keys()].some((k) => OPTION_KEYS.has(k)))
      .map(([i]) => i)
      .sort();
  const calls = new Map<string, { args: number[]; orModule: number[] }>();
  const methods = new Set<string>();
  const reach = new Map<string, Reach>();
  for (const name of file.getExportedDeclarations().keys()) {
    const unit = units.get(name);
    if (unit) {
      reach.set(name, unit.reach);
      const args = optionArgs(unit);
      // Holds a module as-is (not one built from it, as createQuerySystem does).
      const orModule = args.filter((i) =>
        [...unit.reach.get(i)!].some(
          ([k, direct]) => direct && MODULE_KEYS.has(k),
        ),
      );
      if (args.length) calls.set(name, { args, orModule });
    }
    for (const [key, u] of units)
      if (key.startsWith(`${name}.`) && optionArgs(u).length) methods.add(key);
  }
  return { calls, methods, reach };
}

describe("directive migrate 2 — F14 adapter calls that forward options", () => {
  const listed = new Map(
    ADAPTER_FACTORIES.map((a) => [
      `${a.adapter}:${a.callee}`,
      { args: [...a.args], orModule: [...(a.orModule ?? [])] },
    ]),
  );
  const sinks = new Map<string, Reach>();
  for (const sink of SINKS)
    for (const [name, reach] of forwarders(join(PACKAGES, sink)).reach)
      sinks.set(name, reach);
  const found = new Set<string>();
  const methods = new Set<string>();

  it("sees createQuerySystem forward its options", () => {
    expect(sinks.get("createQuerySystem")?.get(0)?.has("history")).toBe(true);
  });

  for (const adapter of ADAPTERS) {
    const result = forwarders(join(PACKAGES, adapter), sinks);
    for (const m of result.methods) methods.add(m);
    const pkg = adapter.split("/")[0]!;
    for (const [name, spec] of result.calls) {
      it(`${pkg}: ${name} forwards options at argument ${spec.args.join(", ")}`, () => {
        expect(listed.get(`${pkg}:${name}`)).toEqual(spec);
      });
      found.add(`${pkg}:${name}`);
    }
  }

  it("lists no adapter call that does not forward options", () => {
    expect([...listed.keys()].sort()).toEqual([...found].sort());
  });

  it("names every class method that forwards options (not covered)", () => {
    expect([...methods].sort()).toEqual([...METHODS_NOT_COVERED].sort());
  });
});
