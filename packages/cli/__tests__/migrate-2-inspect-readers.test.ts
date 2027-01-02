import { join } from "node:path";
import { Node, Project, SyntaxKind } from "ts-morph";
import { describe, expect, it } from "vitest";
import { INSPECT_READERS } from "../src/lib/migrate-2/rules.js";

/**
 * F5's list of adapter calls that need inspect() is derived from the
 * adapters' source, not written from memory: an export reads inspect when
 * its code (closures included) calls `<x>.inspect()` or
 * `computeInspectState()`, directly or through another declaration in the
 * same file. Every such export must be in INSPECT_READERS, with `arg` the
 * index of its `system` parameter.
 */
const PACKAGES = join(__dirname, "..", "..");
const ADAPTERS = [
  "react/src/index.tsx",
  "vue/src/index.ts",
  "svelte/src/index.ts",
  "solid/src/index.ts",
  "lit/src/index.ts",
];
const HELPERS = new Set(["computeInspectState"]);

/**
 * Exports that reach inspect only through a hook they return, never on the
 * call itself. Not covered by F5 yet (follow-up): createDirectiveContext's
 * returned `useInspect` reads the context system.
 */
const NOT_CALL_READERS = new Set(["createDirectiveContext"]);

function inspectReaders(path: string): Map<string, number> {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  const file = project.addSourceFileAtPath(path);
  const decls = new Map<string, Node[]>();
  const add = (name: string | undefined, node: Node) => {
    if (!name) return;
    decls.set(name, [...(decls.get(name) ?? []), node]);
  };
  for (const fn of file.getFunctions()) add(fn.getName(), fn);
  for (const cls of file.getClasses()) add(cls.getName(), cls);
  for (const v of file.getVariableDeclarations()) add(v.getName(), v);

  const direct = new Set<string>();
  const edges = new Map<string, Set<string>>();
  for (const [name, nodes] of decls) {
    const out = new Set<string>();
    for (const node of nodes) {
      const cls = Node.isClassDeclaration(node) ? node : undefined;
      const base = cls?.getExtends()?.getExpression().getText();
      if (base) out.add(base);
      const calls = [
        ...node.getDescendantsOfKind(SyntaxKind.CallExpression),
        ...node.getDescendantsOfKind(SyntaxKind.NewExpression),
      ];
      for (const call of calls) {
        const callee = call.getExpression();
        if (
          Node.isPropertyAccessExpression(callee) &&
          callee.getName() === "inspect"
        ) {
          direct.add(name);
        } else if (Node.isIdentifier(callee)) {
          const id = callee.getText();
          if (HELPERS.has(id)) direct.add(name);
          else if (decls.has(id) && id !== name) out.add(id);
        }
      }
    }
    edges.set(name, out);
  }
  const readers = new Set(direct);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, out] of edges) {
      if (readers.has(name)) continue;
      if ([...out].some((n) => readers.has(n))) {
        readers.add(name);
        grew = true;
      }
    }
  }

  const result = new Map<string, number>();
  for (const name of file.getExportedDeclarations().keys()) {
    if (!readers.has(name) || NOT_CALL_READERS.has(name)) continue;
    const node = decls.get(name)?.[0];
    const params = Node.isClassDeclaration(node)
      ? (node.getConstructors()[0]?.getParameters() ?? [])
      : Node.isFunctionDeclaration(node)
        ? node.getParameters()
        : [];
    result.set(
      name,
      params.findIndex((p) => p.getName() === "system"),
    );
  }
  return result;
}

describe("directive migrate 2 — F5 inspect readers", () => {
  const listed = new Map(INSPECT_READERS.map((r) => [r.callee, r.arg ?? 0]));
  const found = new Map<string, number>();
  for (const adapter of ADAPTERS) {
    for (const [name, arg] of inspectReaders(join(PACKAGES, adapter))) {
      it(`${adapter}: ${name} is an F5 call with system at argument ${arg}`, () => {
        expect(arg).toBeGreaterThanOrEqual(0);
        expect(listed.get(name)).toBe(arg);
      });
      found.set(name, arg);
    }
  }

  it("lists no name that no adapter exports as an inspect reader", () => {
    expect([...listed.keys()].sort()).toEqual([...found.keys()].sort());
  });
});
