/**
 * `directive migrate 2 [paths...] [--dry-run] [--check] [--scope project|file]`
 *
 * The narrow 1.x -> 2.0 codemod (RFC B5, B7): feature settings and feature
 * member uses become `@directive-run/core/<feature>` imports. Anything it
 * cannot prove safe gets a `// TODO(directive-2): <reason>` line.
 *
 *   (default)   rewrite files in place and print what changed
 *   --dry-run   print a diff summary, write nothing
 *   --check     write nothing; exit 1 if any file would change (CI)
 *   --scope     project (default) or file: with file, each file is migrated
 *               on its own (test suites)
 *
 * Running it twice changes nothing the second time.
 */

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import pc from "picocolors";
import type { MigrateResult, MigrateScope } from "../lib/migrate-2/engine.js";

interface MigrateCliOptions {
  target?: string;
  paths: string[];
  dryRun: boolean;
  check: boolean;
  help: boolean;
  root: string;
  scope: MigrateScope;
  /** Set when --scope has a value other than project or file. */
  badScope?: string;
}

function parseArgs(args: string[]): MigrateCliOptions {
  const opts: MigrateCliOptions = {
    paths: [],
    dryRun: false,
    check: false,
    help: false,
    root: process.cwd(),
    scope: "project",
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--check") opts.check = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--root") {
      const val = args[++i];
      if (val) opts.root = resolve(val);
    } else if (arg === "--scope" || arg.startsWith("--scope=")) {
      const val = arg === "--scope" ? args[++i] : arg.slice("--scope=".length);
      if (val === "project" || val === "file") opts.scope = val;
      else opts.badScope = val ?? "(none)";
    } else if (opts.target === undefined) opts.target = arg;
    else opts.paths.push(arg);
  }
  return opts;
}

function printUsage(): void {
  console.error(`
Usage: directive migrate 2 [paths...] [--dry-run] [--check] [--scope project|file]

Rewrites Directive 1.x code for the 2.0 feature imports: history/trace
settings, inspect/observe/meta/dynamic/distributable member uses, module
sources, resolver batch, predicate data forms, and plugins that need a
feature. Each feature is imported from @directive-run/core/<feature>.
Anything it cannot prove safe gets a // TODO(directive-2): <reason> line.

Paths are files, directories or globs (default: the current directory).
node_modules, dist and .d.ts files are skipped. .vue and .svelte files are
not parsed; they are listed as skipped.

Options:
  --dry-run      Print a diff summary; write nothing
  --check        Write nothing; exit 1 if any file would change
  --root <dir>   Project root for tsconfig.json and report paths (default: cwd)
  --scope <s>    project (default): a feature use the codemod cannot trace to
                 one system is added to every createSystem in the run.
                 file: each file is migrated on its own, so such a use only
                 adds the feature to systems created in the same file (for
                 test suites, where every file builds its own systems)
  --help         Show this help
`);
}

function lineDelta(
  before: string,
  after: string,
): { add: number; del: number } {
  const count = (lines: string[]) => {
    const m = new Map<string, number>();
    for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const a = count(before.split("\n"));
  const b = count(after.split("\n"));
  let add = 0;
  let del = 0;
  for (const [l, n] of b) add += Math.max(0, n - (a.get(l) ?? 0));
  for (const [l, n] of a) del += Math.max(0, n - (b.get(l) ?? 0));
  return { add, del };
}

export function formatReport(
  result: MigrateResult,
  root: string,
  mode: "write" | "dry-run" | "check",
): string {
  const out: string[] = [];
  const rel = (p: string) => p.replace(`${root}/`, "");
  let todos = 0;
  for (const f of result.changed) {
    const { add, del } = lineDelta(f.before, f.after);
    const rows = [...new Set(f.hits.flatMap((h) => h.row.split(", ")))]
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .join(", ");
    const t = f.hits.filter((h) => h.todo).length;
    todos += t;
    out.push(
      `${pc.bold(rel(f.path))}  ${pc.green(`+${add}`)} ${pc.red(`-${del}`)}  rows: ${rows || "-"}${t ? pc.yellow(`  TODOs: ${t}`) : ""}`,
    );
    if (mode === "dry-run") {
      for (const h of f.hits) {
        const tag = h.todo ? pc.yellow("TODO") : pc.cyan("auto");
        out.push(`  ${h.line}: ${tag} ${h.row} ${h.message}`);
      }
    }
  }
  const skipped = result.skipped ?? [];
  if (skipped.length) {
    out.push(
      pc.yellow(
        `skipped ${skipped.length} .vue/.svelte file${skipped.length === 1 ? "" : "s"} (not parsed; migrate their <script> blocks by hand):`,
      ),
    );
    for (const p of skipped) out.push(`  ${p}`);
  }
  const verb =
    mode === "write"
      ? "changed"
      : mode === "dry-run"
        ? "would change (dry run, nothing written)"
        : "need migration";
  out.push(
    `${result.changed.length} of ${result.filesScanned} files ${verb}; ${todos} TODO(directive-2) lines`,
  );
  return out.join("\n");
}

export async function migrateCommand(args: string[]): Promise<void> {
  const opts = parseArgs(args);
  if (opts.help) {
    printUsage();
    process.exit(0);
  }
  if (opts.target !== "2") {
    console.error(
      pc.red(
        `error: unknown migration target: ${opts.target ?? "(none)"} (only "2" is supported)`,
      ),
    );
    printUsage();
    process.exit(1);
  }

  if (opts.badScope !== undefined) {
    console.error(
      pc.red(
        `error: unknown --scope: ${opts.badScope} (use "project" or "file")`,
      ),
    );
    printUsage();
    process.exit(1);
  }

  const { migrate2 } = await import("../lib/migrate-2/engine.js");
  const result = await migrate2({
    root: opts.root,
    paths: opts.paths.length ? opts.paths : undefined,
    scope: opts.scope,
  });

  if (opts.check) {
    if (result.changed.length === 0) {
      console.log("directive migrate 2: no changes needed");
      return;
    }
    console.error(formatReport(result, opts.root, "check"));
    process.exit(1);
  }

  if (!opts.dryRun) {
    for (const f of result.changed) writeFileSync(f.path, f.after);
  }
  console.log(
    formatReport(result, opts.root, opts.dryRun ? "dry-run" : "write"),
  );
}
