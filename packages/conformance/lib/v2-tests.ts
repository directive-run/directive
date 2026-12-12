/**
 * Conformance option A (RFC B5 §3.2): the ported 1.35 tests, run through
 * `directive migrate 2`, become v2/tests.
 *
 * - `generateV2` runs the codemod in packages/cli/src/lib/migrate-2 (file
 *   scope, as a test suite needs: each file builds its own systems) over
 *   tests/** and returns v2/tests/** (same relative paths) and
 *   v2/codemodTodo.json, which is derived from the generated text (the
 *   `// TODO(directive-2):` lines each file gained), never hand-kept.
 *   `scripts/gen-v2-tests.ts` writes them.
 * - `checkV2` is the check-expects half for v2/tests. What it holds each
 *   committed v2/tests/x to, against tests/x and never against the codemod:
 *   - the same tests, each under the same name, registered the same way (`it`
 *     or `test` and every modifier on it and its describes: `.skip`, `.only`,
 *     `.todo`, `.fails`, `.each`, `.concurrent`, `skipIf`/`runIf` with their
 *     condition) and in the same place (below);
 *   - every assertion, test by test, in the same place: the same if/else
 *     branch, conditional, `&&`/`||`/`??` operand, loop, try/catch/finally,
 *     switch case and enclosing function (other than a test's or suite's own
 *     body), conditions and loop headers as written. Each is read through the
 *     harness's own normaliser (lib/v2-normalise.ts), which touches only the
 *     subject of `expect(...)`; the matcher and expected value are verbatim;
 *   - imports: the port's (the engine helper re-pointed from v2/) plus 2.0
 *     feature factories only.
 *   What it does not check: code outside assertions (setup, a system's
 *   options outside an expect subject, helper bodies) and whether an
 *   assertion is reached at run time (an early `return` or `throw` put before
 *   it). Those are the codemod's to get right; a change to them shows only in
 *   the gen:v2 diff of an oracle-change PR, or as a v2 failure. Freshness is
 *   separate: the committed files equal a fresh generation, so a hand edit or
 *   a stale file fails too.
 *
 * The codemod's source and the ts-morph it runs on are pinned by
 * harness.lock.json (lib/harness.ts), so a codemod edit needs oracle:update
 * and the oracle-change label like any other harness edit.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { Project, type SourceFile } from "ts-morph";
import { engineHelperFor } from "./classify.js";
import { CODEMOD_DIR } from "./harness.js";
import { dynamicSpecifiers, importSignature } from "./imports.js";
import {
  V2_FEATURES,
  assertionsByTest,
  dynamicFeatureImports,
  featureOf,
  featureSpecifier,
  testNames,
} from "./v2-normalise.js";

export const CODEMOD_ENTRY = `${CODEMOD_DIR}/engine.ts`;
/** Relative to packages/conformance. */
export const V2_TESTS = "v2/tests";
export const TODO_FILE = "v2/codemodTodo.json";

const TODO_LINE = /^\s*\/\/\s*TODO\(directive-2\):\s*(.*)$/;

export interface CodemodTodo {
  $comment: string;
  total: number;
  /** v2/tests path → how many TODO(directive-2) lines it gained, and why. */
  files: Record<string, { count: number; reasons: string[] }>;
}

export interface V2Generation {
  /** v2/tests/** path (relative to packages/conformance) → text. */
  files: Map<string, string>;
  todo: CodemodTodo;
}

/** What the generator reads of `migrate2`; the codemod's own types stay in cli. */
type Migrate2 = (options: {
  root: string;
  paths?: string[];
  scope?: "project" | "file";
}) => Promise<{
  changed: Array<{ path: string; before: string; after: string }>;
  skipped: string[];
}>;

function walk(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);

    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

export function v2PathFor(port: string): string {
  return `v2/${port}`;
}

/** The TODO(directive-2) reasons `after` has beyond those `before` has. */
function addedTodos(before: string, after: string): string[] {
  const reasons = (text: string) =>
    text
      .split("\n")
      .map((l) => l.match(TODO_LINE)?.[1])
      .filter((r): r is string => r !== undefined);
  const left = new Map<string, number>();
  for (const r of reasons(before)) {
    left.set(r, (left.get(r) ?? 0) + 1);
  }

  return reasons(after).filter((r) => {
    const n = left.get(r) ?? 0;
    if (n > 0) {
      left.set(r, n - 1);
      return false;
    }

    return true;
  });
}

/** Point the engine helper import at the same file from v2/tests. */
function repointHelper(project: Project, port: string, text: string): string {
  const from = engineHelperFor(port);
  const to = engineHelperFor(v2PathFor(port));
  const sf = project.createSourceFile(`/repoint/${port}`, text, {
    overwrite: true,
  });
  const literals = sf
    .getImportDeclarations()
    .filter((imp) => imp.getModuleSpecifierValue() === from)
    .map((imp) => imp.getModuleSpecifier());
  let out = text;
  for (const lit of literals.sort((a, b) => b.getStart() - a.getStart())) {
    out = `${out.slice(0, lit.getStart())}"${to}"${out.slice(lit.getEnd())}`;
  }

  return out;
}

/** Run the codemod over tests/** and derive v2/tests/** and the TODO list. */
export async function generateV2(repoRoot: string): Promise<V2Generation> {
  const conformanceRoot = join(repoRoot, "packages/conformance");
  const entry = join(repoRoot, CODEMOD_ENTRY);
  // The codemod's hash in the URL, so a process that already loaded the
  // engine (a tamper test) loads an edited one afresh. Only the entry is
  // re-imported: an edited rules.ts needs a new process (gen:v2 is one).
  const hash = createHash("sha256");
  for (const file of walk(join(repoRoot, CODEMOD_DIR)).sort()) {
    hash.update(readFileSync(file));
  }
  const version = hash.digest("hex").slice(0, 16);
  const { migrate2 } = (await import(
    `${pathToFileURL(entry).href}?codemod=${version}`
  )) as { migrate2: Migrate2 };
  const result = await migrate2({
    root: conformanceRoot,
    paths: ["tests"],
    scope: "file",
  });
  if (result.skipped.length > 0) {
    throw new Error(
      `the codemod skipped ${result.skipped.join(", ")}; v2/tests would be incomplete`,
    );
  }
  const changed = new Map<string, string>();
  for (const c of result.changed) {
    const rel = relative(conformanceRoot, c.path);
    if (!rel.startsWith("tests/")) {
      throw new Error(`the codemod changed ${rel}, outside tests/`);
    }
    changed.set(rel, c.after);
  }

  const project = new Project({ useInMemoryFileSystem: true });
  const files = new Map<string, string>();
  const todo: CodemodTodo = {
    $comment:
      "Derived by `pnpm --filter @directive-run/conformance gen:v2` from the TODO(directive-2) lines the codemod added to each v2/tests file. Never edit by hand; check-expects fails if it differs from a fresh generation, and the census fails if `total` differs from oracle-baseline.json `codemodTodo`, a ceiling only oracle:update moves (up only in a PR labelled oracle-change; down whenever the total falls).",
    total: 0,
    files: {},
  };
  const ports = walk(join(conformanceRoot, "tests"))
    .map((f) => relative(conformanceRoot, f))
    .sort();
  for (const port of ports) {
    const before = readFileSync(join(conformanceRoot, port), "utf8");
    const after = repointHelper(project, port, changed.get(port) ?? before);
    const out = v2PathFor(port);
    files.set(out, after);
    const reasons = addedTodos(before, after);
    if (reasons.length > 0) {
      todo.files[out] = { count: reasons.length, reasons };
      todo.total += reasons.length;
    }
  }
  for (const rel of changed.keys()) {
    if (!ports.includes(rel)) {
      throw new Error(`the codemod changed ${rel}, which is not a port`);
    }
  }

  return { files, todo };
}

export function todoText(todo: CodemodTodo): string {
  return `${JSON.stringify(todo, null, 2)}\n`;
}

/** Replace v2/tests and v2/codemodTodo.json with a generation. */
export function writeV2(conformanceRoot: string, gen: V2Generation): void {
  rmSync(join(conformanceRoot, V2_TESTS), { recursive: true, force: true });
  for (const [rel, text] of gen.files) {
    const full = join(conformanceRoot, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  writeFileSync(join(conformanceRoot, TODO_FILE), todoText(gen.todo));
}

function multisetDiff(
  a: string[],
  b: string[],
): { missing: string[]; extra: string[] } {
  const counts = new Map<string, number>();
  for (const x of a) {
    counts.set(x, (counts.get(x) ?? 0) + 1);
  }
  const extra: string[] = [];
  for (const x of b) {
    const n = counts.get(x) ?? 0;
    if (n === 0) {
      extra.push(x);
    } else {
      counts.set(x, n - 1);
    }
  }
  const missing = [...counts].flatMap(([x, n]) => Array(n).fill(x) as string[]);

  return { missing, extra };
}

/** `spec|binding` entries a v2 file may add: a feature's own factory. */
function isFeatureImport(entry: string): boolean {
  const [spec, binding] = entry.split("|") as [string, string];
  const name = binding.split(" as ")[0];

  return (
    name !== undefined && name in V2_FEATURES && spec === featureSpecifier(name)
  );
}

export interface V2CheckResult {
  failures: string[];
  files: number;
  assertions: number;
}

/**
 * v2/tests against tests/ (the rule) and against a fresh generation
 * (freshness). `gen` is computed when not given.
 */
export async function checkV2(
  repoRoot: string,
  gen?: V2Generation,
): Promise<V2CheckResult> {
  const conformanceRoot = join(repoRoot, "packages/conformance");
  const failures: string[] = [];
  const fail = (message: string) => failures.push(message);
  const ports = walk(join(conformanceRoot, "tests"))
    .map((f) => relative(conformanceRoot, f))
    .sort();
  const onDisk = walk(join(conformanceRoot, V2_TESTS))
    .map((f) => relative(conformanceRoot, f))
    .sort();

  // The rule: each v2 file keeps its port's tests and assertions.
  const project = new Project({ useInMemoryFileSystem: true });
  let files = 0;
  let assertions = 0;
  for (const port of ports) {
    const out = v2PathFor(port);
    const full = join(conformanceRoot, out);
    if (!existsSync(full)) {
      fail(`${out} is missing; run gen:v2`);
      continue;
    }
    files++;
    const before = project.createSourceFile(
      `/port/${port}`,
      readFileSync(join(conformanceRoot, port), "utf8"),
      { overwrite: true },
    );
    const after = project.createSourceFile(
      `/v2/${port}`,
      readFileSync(full, "utf8"),
      { overwrite: true },
    );
    failures.push(...compareV2(out, port, before, after));
    assertions += assertionsByTest(before).length;
  }
  for (const file of onDisk) {
    if (!ports.includes(file.replace(/^v2\//, ""))) {
      fail(`${file} is not generated from any port`);
    }
  }

  // Freshness: the committed files are what the generator writes today.
  const fresh = gen ?? (await generateV2(repoRoot));
  for (const [rel, text] of fresh.files) {
    const full = join(conformanceRoot, rel);
    if (existsSync(full) && readFileSync(full, "utf8") !== text) {
      fail(`${rel} differs from a fresh gen:v2 (stale or edited by hand)`);
    }
  }
  const todoPath = join(conformanceRoot, TODO_FILE);
  if (!existsSync(todoPath)) {
    fail(`${TODO_FILE} is missing; run gen:v2`);
  } else if (readFileSync(todoPath, "utf8") !== todoText(fresh.todo)) {
    fail(`${TODO_FILE} differs from a fresh gen:v2 (stale or edited by hand)`);
  }

  return { failures, files, assertions };
}

/** The rule for one file: names, assertions per test, imports. */
export function compareV2(
  out: string,
  port: string,
  before: SourceFile,
  after: SourceFile,
): string[] {
  const failures: string[] = [];
  const fail = (message: string) => failures.push(message);

  const names = multisetDiff(testNames(before), testNames(after));
  for (const m of names.missing) {
    fail(`${out}: test missing or renamed: ${m}`);
  }
  for (const e of names.extra) {
    fail(`${out}: test not in ${port}: ${e}`);
  }

  const asserts = multisetDiff(
    assertionsByTest(before),
    assertionsByTest(after),
  );
  for (const m of asserts.missing) {
    fail(`${out}: assertion missing or changed: ${m.slice(0, 300)}`);
  }
  for (const e of asserts.extra) {
    fail(`${out}: assertion not in ${port}: ${e.slice(0, 300)}`);
  }

  const helper = engineHelperFor(port);
  const repointed = engineHelperFor(out);
  const imports = multisetDiff(
    importSignature(before).map((s) =>
      s.startsWith(`${helper}|`) ? `${repointed}${s.slice(helper.length)}` : s,
    ),
    importSignature(after),
  );
  for (const m of imports.missing) {
    fail(`${out}: import missing or changed: ${m}`);
  }
  for (const e of imports.extra.filter((x) => !isFeatureImport(x))) {
    fail(`${out}: import is neither the port's nor a 2.0 feature: ${e}`);
  }
  const dynamic = multisetDiff(
    dynamicSpecifiers(before),
    dynamicSpecifiers(after),
  );
  const featureLoad = (m: string) =>
    m.startsWith("import:") &&
    featureOf(m.slice("import:".length)) !== undefined;
  for (const m of [
    ...dynamic.missing,
    ...dynamic.extra.filter((x) => !featureLoad(x)),
  ]) {
    fail(`${out}: dynamic specifier differs from ${port}: ${m}`);
  }
  for (const problem of dynamicFeatureImports(after).problems) {
    fail(`${out}: ${problem}`);
  }
  return failures;
}
