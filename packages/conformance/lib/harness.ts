/**
 * The harness: every file that decides what the suite runs and how it judges
 * the result. Its content is pinned by `harness.lock.json`; changing any of it
 * means regenerating the lock, which a pull request may only do with the
 * `oracle-change` label (see lib/guard.ts).
 *
 * That includes the 2.0 codemod (`packages/cli/src/lib/migrate-2/**`), which
 * writes v2/tests (lib/v2-tests.ts), and the ts-morph it runs on: the lock
 * names each codemod file (as `../cli/src/lib/migrate-2/<file>`, relative to
 * packages/conformance) and, under `runtime`, the ts-morph and
 * @ts-morph/common versions the codemod resolves. A codemod file that imports
 * anything the lock does not cover (a file outside migrate-2, a package other
 * than ts-morph or a Node built-in) fails the check.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { Node, Project, SyntaxKind } from "ts-morph";

/** Files at the package root that belong to the harness. */
const ROOT_FILES = [
  "vitest.config.ts",
  "tsconfig.json",
  "package.json",
  "aheadOfV1.json",
  "oracle-baseline.json",
  "v1-pin.json",
];

/** Directories whose every file belongs to the harness. */
const DIRS = ["helpers", "self", "lib", "diff", "contracts"];

/** scripts/: code only; its JSON is generated and checked by check-expects. */
const SCRIPTS = /^scripts\/.*\.ts$/;

export const LOCK_FILE = "harness.lock.json";

/** The 2.0 codemod, repo-relative: every file in it is a harness file. */
export const CODEMOD_DIR = "packages/cli/src/lib/migrate-2";

/** The codemod directory from packages/conformance. */
function codemodDir(conformanceRoot: string): string {
  return join(conformanceRoot, "..", relative("packages", CODEMOD_DIR));
}

/** Packages the codemod may import; their versions are in the lock. */
const CODEMOD_PACKAGES = ["ts-morph"];

function walk(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);

    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** Harness files present on disk, relative to packages/conformance. */
export function harnessFiles(conformanceRoot: string): string[] {
  const out = new Set<string>();
  for (const file of ROOT_FILES) {
    if (existsSync(join(conformanceRoot, file))) {
      out.add(file);
    }
  }
  for (const dir of DIRS) {
    for (const file of walk(join(conformanceRoot, dir))) {
      out.add(relative(conformanceRoot, file));
    }
  }
  for (const file of walk(join(conformanceRoot, "scripts"))) {
    const rel = relative(conformanceRoot, file);
    if (SCRIPTS.test(rel)) {
      out.add(rel);
    }
  }
  for (const file of walk(codemodDir(conformanceRoot))) {
    out.add(relative(conformanceRoot, file));
  }

  return [...out].sort();
}

/** The directory of the package.json that owns a resolved file. */
function packageRoot(file: string, name: string): string {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const pkg = join(dir, "package.json");
    if (
      existsSync(pkg) &&
      (JSON.parse(readFileSync(pkg, "utf8")) as { name?: string }).name === name
    ) {
      return dir;
    }
  }
  throw new Error(`no package.json named ${name} above ${file}`);
}

/**
 * The versions of ts-morph and the @ts-morph/common (which bundles
 * TypeScript) the codemod resolves from its own directory.
 */
export function codemodRuntime(
  conformanceRoot: string,
): Record<string, string> {
  const version = (dir: string) =>
    (
      JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        version: string;
      }
    ).version;
  const fromCodemod = createRequire(join(codemodDir(conformanceRoot), "_.ts"));
  const tsMorph = packageRoot(fromCodemod.resolve("ts-morph"), "ts-morph");
  const common = packageRoot(
    createRequire(join(tsMorph, "package.json")).resolve("@ts-morph/common"),
    "@ts-morph/common",
  );

  return { "ts-morph": version(tsMorph), "@ts-morph/common": version(common) };
}

/**
 * Imports of codemod files that the lock would not cover: a relative import
 * leaving migrate-2 (or naming a file that is not there), or a package other
 * than ts-morph and the Node built-ins.
 */
export function codemodImportProblems(conformanceRoot: string): string[] {
  const dir = codemodDir(conformanceRoot);
  const project = new Project({ useInMemoryFileSystem: true });
  const problems: string[] = [];
  for (const file of walk(dir)) {
    const rel = relative(conformanceRoot, file);
    const sf = project.createSourceFile(
      `/codemod/${rel}`,
      readFileSync(file, "utf8"),
      { overwrite: true },
    );
    const specifiers = [
      ...sf.getImportDeclarations().map((d) => d.getModuleSpecifierValue()),
      ...sf
        .getExportDeclarations()
        .map((d) => d.getModuleSpecifierValue())
        .filter((s): s is string => s !== undefined),
    ];
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (
        callee.getKind() === SyntaxKind.ImportKeyword ||
        (Node.isIdentifier(callee) && callee.getText() === "require")
      ) {
        const arg = call.getArguments()[0];
        specifiers.push(
          arg &&
            (Node.isStringLiteral(arg) ||
              Node.isNoSubstitutionTemplateLiteral(arg))
            ? arg.getLiteralText()
            : `(computed: ${call.getText()})`,
        );
      }
    }
    for (const spec of specifiers) {
      if (spec.startsWith(".")) {
        const target = resolve(dirname(file), spec).replace(/\.js$/, ".ts");
        if (!target.startsWith(`${dir}${sep}`) || !existsSync(target)) {
          problems.push(
            `codemod file ${rel} imports ${spec}, which ${LOCK_FILE} does not cover`,
          );
        }
      } else if (
        !spec.startsWith("node:") &&
        !CODEMOD_PACKAGES.includes(spec)
      ) {
        problems.push(
          `codemod file ${rel} imports ${spec}, which ${LOCK_FILE} does not cover`,
        );
      }
    }
  }

  return problems;
}

/** Whether a path (relative to packages/conformance) is a harness path. */
export function isHarnessPath(rel: string): boolean {
  return (
    ROOT_FILES.includes(rel) ||
    rel === LOCK_FILE ||
    rel === "layers.rules.json" ||
    DIRS.some((d) => rel.startsWith(`${d}/`)) ||
    rel.startsWith("scripts/")
  );
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function computeLock(conformanceRoot: string): Record<string, string> {
  return Object.fromEntries(
    harnessFiles(conformanceRoot).map((f) => [
      f,
      sha256(join(conformanceRoot, f)),
    ]),
  );
}

/** Differences between the harness on disk and its lock. */
export function checkLock(conformanceRoot: string): string[] {
  const lockPath = join(conformanceRoot, LOCK_FILE);
  if (!existsSync(lockPath)) {
    return [`${LOCK_FILE} is missing`];
  }
  const lock = JSON.parse(readFileSync(lockPath, "utf8")) as {
    files: Record<string, string>;
    runtime?: Record<string, string>;
  };
  const locked = lock.files;
  const actual = computeLock(conformanceRoot);
  const failures: string[] = [...codemodImportProblems(conformanceRoot)];
  let runtime: Record<string, string>;
  try {
    runtime = codemodRuntime(conformanceRoot);
  } catch (error) {
    runtime = {};
    failures.push(
      `the codemod's ts-morph cannot be resolved: ${(error as Error).message}`,
    );
  }
  for (const name of new Set([
    ...Object.keys(runtime),
    ...Object.keys(lock.runtime ?? {}),
  ])) {
    if (runtime[name] !== lock.runtime?.[name]) {
      failures.push(
        `the codemod runs on ${name} ${runtime[name] ?? "(none)"}, but ${LOCK_FILE} pins ${lock.runtime?.[name] ?? "(none)"}`,
      );
    }
  }
  for (const [file, hash] of Object.entries(locked)) {
    if (!(file in actual)) {
      failures.push(`harness file ${file} is in the lock but missing`);
    } else if (actual[file] !== hash) {
      failures.push(`harness file ${file} differs from ${LOCK_FILE}`);
    }
  }
  for (const file of Object.keys(actual)) {
    if (!(file in locked)) {
      failures.push(`harness file ${file} is not in ${LOCK_FILE}`);
    }
  }

  return failures;
}
