/**
 * `directive migrate 2` engine: reads a ts-morph project, applies the rule
 * tables in `rules.ts`, and returns the rewritten text per file. It never
 * writes; the command decides that.
 *
 * All edits are collected as text inserts/replacements against the original
 * text and applied at the end, so analysis always sees the unedited tree.
 * Anything the engine cannot prove safe gets a
 * `// TODO(directive-2): <reason>` line above the nearest safe line.
 *
 * ts-morph (and the TypeScript it bundles) is loaded on first use, so other
 * CLI commands do not pay its start-up cost.
 */

import { existsSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type * as TsMorph from "ts-morph";
import type {
  CallExpression,
  Expression,
  NewExpression,
  Node,
  ObjectLiteralExpression,
  Project,
  SourceFile,
} from "ts-morph";
import {
  ADAPTER_FACTORIES,
  ADAPTER_MODULE,
  CONSUMER_RULES,
  CORE_MODULE,
  DATA_FORM_RULES,
  DIRECTIVE_MODULE,
  FEATURE_ORDER,
  type FeatureName,
  MEMBER_RULES,
  MODULE_FACTORY,
  OPTION_RULES,
  PREWRAPPED_SOURCE_HELPERS,
  READ_RULES,
  SYSTEM_FACTORIES,
  TODO_PREFIX,
  WRAP_RULES,
  ZERO_CONFIG_RULE,
  featureModule,
} from "./rules.js";

let tm: typeof TsMorph;

async function loadTsMorph(): Promise<typeof TsMorph> {
  tm ??= await import("ts-morph");
  return tm;
}

// ============================================================================
// Public types
// ============================================================================

export interface MigrateHit {
  file: string;
  line: number;
  row: string;
  message: string;
  todo: boolean;
}

export interface MigrateFileResult {
  path: string;
  before: string;
  after: string;
  hits: MigrateHit[];
}

export interface MigrateResult {
  /** Files whose text changes. */
  changed: MigrateFileResult[];
  /** Every hit, including those in unchanged files (none today). */
  hits: MigrateHit[];
  filesScanned: number;
}

export interface MigrateOptions {
  /** Project root: TODO paths are relative to it. */
  root: string;
  /** Files, directories or globs (real file system). Default: root. */
  paths?: string[];
  /** In-memory files (tests). Keys are absolute paths. */
  files?: Record<string, string>;
}

const SOURCE_GLOB = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const EXCLUDES = ["!**/node_modules/**", "!**/dist/**", "!**/*.d.ts"];

export async function migrate2(
  options: MigrateOptions,
): Promise<MigrateResult> {
  const t = await loadTsMorph();
  const compilerOptions = {
    allowJs: true,
    jsx: t.ts.JsxEmit.Preserve,
    target: t.ts.ScriptTarget.ES2022,
    module: t.ts.ModuleKind.ESNext,
    moduleResolution: t.ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
  };
  let project: Project;
  if (options.files) {
    project = new t.Project({ useInMemoryFileSystem: true, compilerOptions });
    for (const [path, text] of Object.entries(options.files)) {
      project.createSourceFile(path, text);
    }
  } else {
    const tsconfig = join(options.root, "tsconfig.json");
    project = existsSync(tsconfig)
      ? new t.Project({
          tsConfigFilePath: tsconfig,
          skipAddingFilesFromTsConfig: true,
          compilerOptions: { allowJs: true, noEmit: true },
        })
      : new t.Project({ compilerOptions });
    const globs = (options.paths?.length ? options.paths : [options.root]).map(
      (p) => {
        const abs = resolve(options.root, p);
        return existsSync(abs) && statSync(abs).isDirectory()
          ? join(abs, SOURCE_GLOB)
          : abs;
      },
    );
    project.addSourceFilesAtPaths([...globs, ...EXCLUDES]);
  }
  return new Migration(project, options.root).run();
}

// ============================================================================
// Engine
// ============================================================================

interface Edit {
  pos: number;
  end: number;
  text: string;
  seq: number;
}

interface Factory {
  call: CallExpression | NewExpression;
  file: SourceFile;
  name: string;
  options: ObjectLiteralExpression | undefined;
  configured: Set<FeatureName>;
  implicit: Set<FeatureName>;
  /** Traced needs: feature -> reasons (row + text). */
  needs: Map<FeatureName, { row: string; why: string }[]>;
}

interface Use {
  row: string;
  member: string;
  node: Node;
}

type Trace = Factory[] | undefined;

class Migration {
  private edits = new Map<SourceFile, Edit[]>();
  private todos = new Map<
    SourceFile,
    Map<number, { indent: string; msgs: string[] }>
  >();
  private hits: MigrateHit[] = [];
  private seq = 0;
  private factories: Factory[] = [];
  private factoryByNode = new Map<Node, Factory>();
  private globalNeeds = new Map<FeatureName, Use[]>();
  private localNames = new Map<SourceFile, Map<FeatureName, string>>();
  private newImports = new Map<SourceFile, Set<FeatureName>>();
  private takenNames = new Map<SourceFile, Set<string>>();

  constructor(
    private project: Project,
    private root: string,
  ) {}

  run(): MigrateResult {
    const files = this.project
      .getSourceFiles()
      .filter((f) => !f.isDeclarationFile())
      .sort((a, b) => a.getFilePath().localeCompare(b.getFilePath()));
    for (const f of files) this.collectFactories(f);
    for (const f of files) this.rewriteOptions(f);
    for (const f of files) this.scanMembers(f);
    for (const f of files) this.scanConsumers(f);
    for (const f of files) this.scanDefinitions(f);
    this.applyNeeds();
    for (const f of files) this.addImports(f);

    const changed: MigrateFileResult[] = [];
    for (const f of files) {
      const before = f.getFullText();
      const after = this.render(f, before);
      if (after !== before) {
        const path = this.rel(f);
        changed.push({
          path: f.getFilePath(),
          before,
          after,
          hits: this.hits.filter((h) => h.file === path),
        });
      }
    }
    return { changed, hits: this.hits, filesScanned: files.length };
  }

  // --------------------------------------------------------------------------
  // Step 1: system factories
  // --------------------------------------------------------------------------

  private collectFactories(file: SourceFile): void {
    const { SyntaxKind } = tm;
    for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const name = this.calleeName(call.getExpression(), CORE_MODULE);
      const spec = SYSTEM_FACTORIES.find((s) => s.name === name);
      if (!spec) continue;
      const arg = call.getArguments()[0];
      const options =
        arg && tm.Node.isObjectLiteralExpression(arg) ? arg : undefined;
      const factory: Factory = {
        call,
        file,
        name: spec.name,
        options,
        configured: new Set(),
        implicit: new Set(spec.implicit),
        needs: new Map(),
      };
      if (options) {
        for (const p of options.getProperties()) {
          const key = this.propName(p);
          const feature = FEATURE_ORDER.find((f) => f === key);
          if (!feature) continue;
          if (tm.Node.isPropertyAssignment(p)) {
            const init = p.getInitializer();
            if (init && this.isOff(init)) continue;
          }
          factory.configured.add(feature);
        }
      }
      this.factories.push(factory);
      this.factoryByNode.set(call, factory);
    }
  }

  // --------------------------------------------------------------------------
  // Step 2: F1, F3, F4, F14 option rewrites
  // --------------------------------------------------------------------------

  private rewriteOptions(file: SourceFile): void {
    const { SyntaxKind } = tm;
    const objects: ObjectLiteralExpression[] = [];
    for (const f of this.factories) {
      if (f.file === file && f.options) objects.push(f.options);
    }
    const calls = [
      ...file.getDescendantsOfKind(SyntaxKind.CallExpression),
      ...file.getDescendantsOfKind(SyntaxKind.NewExpression),
    ];
    for (const call of calls) {
      const name = this.calleeName(call.getExpression(), ADAPTER_MODULE);
      if (!name || !ADAPTER_FACTORIES.includes(name)) continue;
      for (const arg of call.getArguments()) {
        if (tm.Node.isObjectLiteralExpression(arg)) objects.push(arg);
      }
    }

    for (const obj of objects) {
      const adapter = !this.factoryByNode.has(obj.getParent() as Node);
      for (const rule of OPTION_RULES) {
        const row = adapter ? "F14" : rule.row;
        const prop = obj.getProperty(rule.key);
        if (!prop) continue;
        if (tm.Node.isShorthandPropertyAssignment(prop)) {
          this.todo(
            prop,
            row,
            `\`${rule.key}\` is not a literal; 2.0 takes ${rule.key}() from "${featureModule(rule.feature)}" (e.g. \`cond ? ${rule.key}() : undefined\`)`,
          );
          continue;
        }
        if (!tm.Node.isPropertyAssignment(prop)) continue;
        const init = prop.getInitializer();
        if (!init || this.isOff(init) || this.isFeatureCall(init, rule.feature))
          continue;
        if (init.getKind() === SyntaxKind.TrueKeyword) {
          const local = this.localName(file, rule.feature);
          this.replace(file, init.getStart(), init.getEnd(), `${local}()`);
          this.hit(init, row, `${rule.key}: true -> ${rule.key}: ${local}()`);
        } else if (tm.Node.isObjectLiteralExpression(init)) {
          const local = this.localName(file, rule.feature);
          this.wrap(file, init, local);
          this.hit(init, row, `${rule.key}: {…} -> ${local}({…})`);
        } else {
          this.todo(
            prop,
            row,
            `\`${rule.key}: ${this.short(init)}\` is not a literal; 2.0 takes ${rule.key}() from "${featureModule(rule.feature)}" (e.g. \`cond ? ${rule.key}() : undefined\`)`,
          );
        }
      }
      const zc = obj.getProperty(ZERO_CONFIG_RULE.key);
      if (
        zc &&
        tm.Node.isPropertyAssignment(zc) &&
        zc.getInitializer()?.getKind() === SyntaxKind.TrueKeyword &&
        !obj.getProperty("history")
      ) {
        this.todo(
          zc,
          ZERO_CONFIG_RULE.row,
          `zeroConfig no longer turns on history in development; add \`history: history()\` from "${featureModule("history")}" if you relied on it`,
        );
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 3: F2, F4 reads; F5–F7, F9, F10 member uses (rules 2 and 3)
  // --------------------------------------------------------------------------

  private scanMembers(file: SourceFile): void {
    const { SyntaxKind } = tm;
    for (const pa of file.getDescendantsOfKind(
      SyntaxKind.PropertyAccessExpression,
    )) {
      const name = pa.getName();
      const inner = pa.getExpression();
      for (const rule of MEMBER_RULES) {
        if (rule.member !== name) continue;
        let receiver: Expression = inner;
        if (rule.under) {
          if (
            !tm.Node.isPropertyAccessExpression(inner) ||
            !rule.under.includes(inner.getName())
          )
            continue;
          receiver = inner.getExpression();
        }
        const cls = this.classify(receiver);
        if (cls === "none") continue;
        const label = rule.under
          ? `${(inner as TsMorph.PropertyAccessExpression).getName()}.${name}`
          : name;
        if (cls === "untraced") {
          this.addGlobal(rule.feature, {
            row: rule.row,
            member: label,
            node: pa,
          });
        } else {
          this.addNeed(cls, rule.feature, rule.row, `${label} is used`);
        }
      }
      for (const rule of READ_RULES) {
        if (rule.member !== name) continue;
        const cls = this.classify(inner);
        if (cls === "none") continue;
        const f = cls === "untraced" ? undefined : cls;
        if (f?.options && f.configured.has(rule.feature)) continue;
        const why = f?.options
          ? `\`${name}\` is not configured on this system`
          : `cannot tell whether this system configures ${rule.feature}`;
        this.todo(
          pa,
          rule.row,
          `${why}: in 2.0 reading it throws (1.35 gave null); add \`${rule.feature}: ${rule.feature}()\` to createSystem or probe with hasFeature(system, ${rule.feature})`,
        );
      }
    }
    for (const ea of file.getDescendantsOfKind(
      SyntaxKind.ElementAccessExpression,
    )) {
      const arg = ea.getArgumentExpression();
      if (!arg || tm.Node.isStringLiteral(arg) || tm.Node.isNumericLiteral(arg))
        continue;
      if (this.classify(ea.getExpression()) === "none") continue;
      this.todo(
        ea,
        "F5",
        "dynamic member access on a system; if it reads inspect, observe, meta, history, trace, the dynamic members or distributable, add that feature to createSystem",
      );
    }
  }

  // --------------------------------------------------------------------------
  // Step 4: rule 6 (F17–F20) plugins, F21 helpers, useInspect
  // --------------------------------------------------------------------------

  private scanConsumers(file: SourceFile): void {
    for (const call of file.getDescendantsOfKind(
      tm.SyntaxKind.CallExpression,
    )) {
      const name = this.calleeName(call.getExpression(), DIRECTIVE_MODULE);
      const rule = CONSUMER_RULES.find((r) => r.callee === name);
      if (!rule) continue;
      let traced: Trace;
      if (rule.kind === "plugin") {
        traced = this.trace(call);
      } else {
        const arg = call.getArguments()[0];
        const cls = arg ? this.classify(arg as Expression) : "untraced";
        traced = cls === "none" || cls === "untraced" ? undefined : [cls];
      }
      for (const feature of rule.features) {
        if (traced) {
          for (const f of traced) {
            this.addNeed(f, feature, rule.row, `${rule.callee}() needs it`);
          }
        } else {
          this.addGlobal(feature, {
            row: rule.row,
            member: `${rule.callee}()`,
            node: call,
          });
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 5: rule 4 (F11, F12) wrappers, rule 5 (F13) data forms
  // --------------------------------------------------------------------------

  private scanDefinitions(file: SourceFile): void {
    const { SyntaxKind } = tm;
    for (const prop of file.getDescendantsOfKind(
      SyntaxKind.PropertyAssignment,
    )) {
      const parent = prop.getParent();
      if (!tm.Node.isObjectLiteralExpression(parent)) continue;
      if (!this.isModuleDef(parent)) continue;
      const key = this.propName(prop);
      const init = prop.getInitializer();
      if (!init) continue;
      if (key === WRAP_RULES.sources.container) this.wrapSources(file, init);
      const entries = this.entries(init);
      if (key === WRAP_RULES.batch.container) {
        for (const def of entries) this.wrapBatch(file, def);
      }
      for (const rule of DATA_FORM_RULES) {
        if (rule.container !== key) continue;
        for (const def of entries) {
          const p = def.getProperty(rule.key);
          if (!p || !tm.Node.isPropertyAssignment(p)) continue;
          const value = p.getInitializer();
          if (!value) continue;
          if (rule.objectOnly && this.isFunctionValue(value)) continue;
          const traced = this.trace(p);
          if (traced) {
            for (const f of traced) {
              this.addNeed(f, "predicates", rule.row, `${rule.what} is used`);
            }
          } else {
            this.addGlobal("predicates", {
              row: rule.row,
              member: rule.what,
              node: p,
            });
          }
        }
      }
    }
  }

  private wrapSources(file: SourceFile, init: Expression): void {
    const { row, feature } = WRAP_RULES.sources;
    if (!tm.Node.isObjectLiteralExpression(init)) {
      this.todo(
        init,
        row,
        `\`sources:\` is not an object literal; wrap each def in source() from "${featureModule(feature)}" (defs from @directive-run/sources or @directive-run/query are already wrapped)`,
      );
      return;
    }
    for (const p of init.getProperties()) {
      const name = this.propName(p) ?? "?";
      const value = tm.Node.isPropertyAssignment(p)
        ? p.getInitializer()
        : undefined;
      if (value && tm.Node.isObjectLiteralExpression(value)) {
        const local = this.localName(file, feature);
        this.wrap(file, value, local);
        this.hit(value, row, `sources.${name}: {…} -> ${local}({…})`);
        continue;
      }
      if (value && this.isFeatureCall(value, feature)) continue;
      if (value && this.isPrewrapped(value)) continue;
      if (tm.Node.isSpreadAssignment(p)) {
        this.todo(
          p,
          row,
          `\`${this.short(p)}\` in sources: cannot be checked; wrap each def it holds in source() from "${featureModule(feature)}" unless it comes from @directive-run/sources or @directive-run/query (already wrapped)`,
        );
        continue;
      }
      this.todo(
        p,
        row,
        `sources.${name} is not an object literal; wrap it in source() from "${featureModule(feature)}" unless it comes from @directive-run/sources or @directive-run/query (already wrapped)`,
      );
    }
  }

  private wrapBatch(file: SourceFile, def: ObjectLiteralExpression): void {
    const { row, key, feature } = WRAP_RULES.batch;
    const p = def.getProperty(key);
    if (!p) return;
    const value = tm.Node.isPropertyAssignment(p)
      ? p.getInitializer()
      : undefined;
    if (value && (this.isOff(value) || this.isFeatureCall(value, feature)))
      return;
    if (value && tm.Node.isObjectLiteralExpression(value)) {
      const enabled = value.getProperty("enabled");
      if (
        enabled &&
        tm.Node.isPropertyAssignment(enabled) &&
        enabled.getInitializer()?.getKind() === tm.SyntaxKind.FalseKeyword
      )
        return;
      const local = this.localName(file, feature);
      this.wrap(file, value, local);
      this.hit(value, row, `batch: {…} -> ${local}({…})`);
      return;
    }
    this.todo(
      p,
      row,
      `resolver \`batch\` is not an object literal; wrap it in batch() from "${featureModule(feature)}" when batching is enabled`,
    );
  }

  // --------------------------------------------------------------------------
  // Step 6: add needed features to systems (rules 2, 3, 5, 6)
  // --------------------------------------------------------------------------

  private applyNeeds(): void {
    const added = new Map<Factory, Map<FeatureName, string | undefined>>();
    const want = (f: Factory, feature: FeatureName, todo?: string) => {
      if (f.configured.has(feature) || f.implicit.has(feature)) return;
      let m = added.get(f);
      if (!m) added.set(f, (m = new Map()));
      if (!m.has(feature) || (m.get(feature) && !todo)) m.set(feature, todo);
    };
    for (const f of this.factories) {
      for (const feature of f.needs.keys()) want(f, feature);
    }
    for (const feature of FEATURE_ORDER) {
      const uses = this.globalNeeds.get(feature);
      if (!uses?.length) continue;
      const first = uses
        .map((u) => ({ u, file: this.rel(u.node.getSourceFile()) }))
        .sort(
          (a, b) =>
            a.file.localeCompare(b.file) ||
            a.u.node.getStart() - b.u.node.getStart(),
        )[0]!;
      const reason = `added ${feature}() because ${first.u.member} is used in ${first.file}${uses.length > 1 ? ` (and ${uses.length - 1} more)` : ""} and could not be traced to one system; remove if this system never uses it`;
      if (this.factories.length === 0) {
        for (const u of uses) {
          this.todo(
            u.node,
            u.row,
            `${u.member} needs ${feature}() on the system it runs on; add \`${feature}: ${feature}()\` from "${featureModule(feature)}" to that createSystem`,
          );
        }
        continue;
      }
      for (const f of this.factories) want(f, feature, reason);
    }

    for (const [f, features] of added) {
      const ordered = FEATURE_ORDER.filter((x) => features.has(x));
      const rows = (feature: FeatureName) =>
        [...new Set((f.needs.get(feature) ?? []).map((r) => r.row))].join(", ");
      if (!f.options) {
        this.todo(
          f.call,
          rows(ordered[0]!) || "F5",
          `this system needs ${ordered.map((x) => `${x}()`).join(", ")} but its options are not an object literal; add them by hand`,
        );
        continue;
      }
      const props = ordered.map((x) => `${x}: ${this.localName(f.file, x)}()`);
      this.addProperties(f.file, f.options, props);
      for (const x of ordered) {
        const todo = features.get(x);
        if (todo) this.todo(f.call, rows(x) || "rule 3", todo);
        else this.hit(f.call, rows(x), `added ${x}()`);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 7: imports
  // --------------------------------------------------------------------------

  private addImports(file: SourceFile): void {
    const wanted = this.newImports.get(file);
    if (!wanted?.size) return;
    const quote = this.quoteOf(file);
    const fresh: string[] = [];
    for (const feature of FEATURE_ORDER) {
      if (!wanted.has(feature)) continue;
      const local = this.localNames.get(file)!.get(feature)!;
      const spec = local === feature ? feature : `${feature} as ${local}`;
      const existing = file
        .getImportDeclarations()
        .find(
          (d) =>
            !d.isTypeOnly() &&
            d.getModuleSpecifierValue() === featureModule(feature) &&
            d.getNamedImports().length > 0,
        );
      if (existing) {
        const last = existing.getNamedImports().at(-1)!;
        this.insert(file, last.getEnd(), `, ${spec}`);
      } else {
        fresh.push(
          `import { ${spec} } from ${quote}${featureModule(feature)}${quote};`,
        );
      }
    }
    if (!fresh.length) return;
    const imports = file.getImportDeclarations();
    if (imports.length) {
      this.insert(file, imports.at(-1)!.getEnd(), `\n${fresh.join("\n")}`);
      return;
    }
    // After a shebang or a directive prologue ("use client"), else at the top.
    let pos = 0;
    for (const st of file.getStatements()) {
      if (
        tm.Node.isExpressionStatement(st) &&
        tm.Node.isStringLiteral(st.getExpression())
      ) {
        pos = st.getEnd();
      } else break;
    }
    if (pos > 0) this.insert(file, pos, `\n${fresh.join("\n")}`);
    else {
      const text = file.getFullText();
      const shebang = text.startsWith("#!") ? text.indexOf("\n") + 1 : 0;
      this.insert(file, shebang, `${fresh.join("\n")}\n`);
    }
  }

  // --------------------------------------------------------------------------
  // Tracing
  // --------------------------------------------------------------------------

  /**
   * Which factories receive `node`? Walks up to the nearest factory call
   * (inline use) or variable declaration (then follows its references).
   * `undefined` means untraced.
   */
  private trace(node: Node, depth = 0, seen = new Set<Node>()): Trace {
    if (depth > 4) return undefined;
    for (let cur = node.getParent(); cur; cur = cur.getParent()) {
      const f = this.factoryByNode.get(cur);
      if (f) return [f];
      if (tm.Node.isVariableDeclaration(cur)) {
        const nameNode = cur.getNameNode();
        if (!tm.Node.isIdentifier(nameNode) || seen.has(cur)) return undefined;
        seen.add(cur);
        const out = new Set<Factory>();
        for (const ref of nameNode.findReferencesAsNodes()) {
          if (ref === nameNode) continue;
          for (const x of this.trace(ref, depth + 1, seen) ?? []) out.add(x);
        }
        return out.size ? [...out] : undefined;
      }
      if (
        tm.Node.isSourceFile(cur) ||
        tm.Node.isReturnStatement(cur) ||
        tm.Node.isExportAssignment(cur) ||
        tm.Node.isFunctionDeclaration(cur) ||
        tm.Node.isArrowFunction(cur) ||
        tm.Node.isFunctionExpression(cur) ||
        tm.Node.isMethodDeclaration(cur) ||
        tm.Node.isClassDeclaration(cur)
      )
        return undefined;
    }
    return undefined;
  }

  /** A traced factory, an untraced system, or not a system at all. */
  private classify(expr: Node): Factory | "untraced" | "none" {
    const e = this.strip(expr);
    if (tm.Node.isIdentifier(e)) {
      let sym = e.getSymbol();
      if (sym?.isAlias()) sym = sym.getAliasedSymbol() ?? sym;
      for (const d of sym?.getDeclarations() ?? []) {
        if (!tm.Node.isVariableDeclaration(d)) continue;
        const init = d.getInitializer();
        const f = init ? this.factoryByNode.get(this.strip(init)) : undefined;
        if (f) return f;
      }
    }
    return this.looksLikeSystem(e) ? "untraced" : "none";
  }

  private looksLikeSystem(e: Node): boolean {
    let type: TsMorph.Type | undefined;
    try {
      type = e.getType();
    } catch {
      type = undefined;
    }
    if (type && !type.isAny() && !type.isUnknown()) {
      const t = type.getApparentType();
      return Boolean(t.getProperty("facts") && t.getProperty("dispatch"));
    }
    const name = tm.Node.isIdentifier(e)
      ? e.getText()
      : tm.Node.isPropertyAccessExpression(e)
        ? e.getName()
        : "";
    return /(^sys$|system$)/i.test(name);
  }

  // --------------------------------------------------------------------------
  // Helpers
  // --------------------------------------------------------------------------

  private addNeed(
    f: Factory,
    feature: FeatureName,
    row: string,
    why: string,
  ): void {
    const list = f.needs.get(feature) ?? [];
    list.push({ row, why });
    f.needs.set(feature, list);
  }

  private addGlobal(feature: FeatureName, use: Use): void {
    const list = this.globalNeeds.get(feature) ?? [];
    list.push(use);
    this.globalNeeds.set(feature, list);
  }

  private strip(n: Node): Node {
    let cur = n;
    while (
      tm.Node.isParenthesizedExpression(cur) ||
      tm.Node.isAwaitExpression(cur) ||
      tm.Node.isAsExpression(cur) ||
      tm.Node.isNonNullExpression(cur) ||
      tm.Node.isSatisfiesExpression(cur)
    ) {
      cur = cur.getExpression();
    }
    return cur;
  }

  /** Name of a callee imported (directly or via namespace) from `module`. */
  private calleeName(callee: Node, module: RegExp): string | undefined {
    if (tm.Node.isIdentifier(callee)) {
      const origin = this.importOf(callee);
      return origin && module.test(origin.module) ? origin.name : undefined;
    }
    if (tm.Node.isPropertyAccessExpression(callee)) {
      const ns = callee.getExpression();
      if (!tm.Node.isIdentifier(ns)) return undefined;
      const origin = this.importOf(ns);
      return origin?.namespace && module.test(origin.module)
        ? callee.getName()
        : undefined;
    }
    return undefined;
  }

  private importOf(
    id: TsMorph.Identifier,
  ): { module: string; name: string; namespace: boolean } | undefined {
    for (const d of id.getSymbol()?.getDeclarations() ?? []) {
      if (tm.Node.isImportSpecifier(d)) {
        return {
          module: d.getImportDeclaration().getModuleSpecifierValue(),
          name: d.getName(),
          namespace: false,
        };
      }
      if (tm.Node.isNamespaceImport(d)) {
        const decl = d.getFirstAncestorByKind(tm.SyntaxKind.ImportDeclaration);
        if (decl) {
          return {
            module: decl.getModuleSpecifierValue(),
            name: d.getName(),
            namespace: true,
          };
        }
      }
    }
    return undefined;
  }

  private isFeatureCall(n: Node, feature: FeatureName): boolean {
    const e = this.strip(n);
    if (!tm.Node.isCallExpression(e)) return false;
    const callee = e.getExpression();
    if (!tm.Node.isIdentifier(callee)) return false;
    const origin = this.importOf(callee);
    return origin?.module === featureModule(feature) && origin.name === feature;
  }

  private isPrewrapped(n: Node): boolean {
    const e = this.strip(n);
    if (!tm.Node.isCallExpression(e)) return false;
    const callee = e.getExpression();
    if (!tm.Node.isIdentifier(callee)) return false;
    const origin = this.importOf(callee);
    return Boolean(
      origin &&
        PREWRAPPED_SOURCE_HELPERS.some(
          (h) => h.module.test(origin.module) && h.name.test(origin.name),
        ),
    );
  }

  /** `false`, `undefined`, `null`: the feature is off. */
  private isOff(n: Node): boolean {
    const k = n.getKind();
    return (
      k === tm.SyntaxKind.FalseKeyword ||
      k === tm.SyntaxKind.NullKeyword ||
      (tm.Node.isIdentifier(n) && n.getText() === "undefined")
    );
  }

  private isFunctionValue(n: Node): boolean {
    const e = this.strip(n);
    return tm.Node.isArrowFunction(e) || tm.Node.isFunctionExpression(e);
  }

  private isModuleDef(obj: ObjectLiteralExpression): boolean {
    if (obj.getProperty("schema")) return true;
    const parent = obj.getParent();
    if (!tm.Node.isCallExpression(parent)) return false;
    const callee = parent.getExpression();
    const name = tm.Node.isIdentifier(callee)
      ? callee.getText()
      : tm.Node.isPropertyAccessExpression(callee)
        ? callee.getName()
        : "";
    return MODULE_FACTORY.test(name);
  }

  /** Entry objects of a definition map (`{ a: {…}, b: {…} }`). */
  private entries(init: Expression): ObjectLiteralExpression[] {
    if (!tm.Node.isObjectLiteralExpression(init)) return [];
    const out: ObjectLiteralExpression[] = [];
    for (const p of init.getProperties()) {
      if (!tm.Node.isPropertyAssignment(p)) continue;
      const v = p.getInitializer();
      if (v && tm.Node.isObjectLiteralExpression(v)) out.push(v);
    }
    return out;
  }

  private propName(p: Node): string | undefined {
    if (
      tm.Node.isPropertyAssignment(p) ||
      tm.Node.isShorthandPropertyAssignment(p) ||
      tm.Node.isMethodDeclaration(p)
    ) {
      const n = p.getNameNode();
      if (tm.Node.isIdentifier(n)) return n.getText();
      if (tm.Node.isStringLiteral(n)) return n.getLiteralValue();
      return n.getText();
    }
    return undefined;
  }

  /** Local identifier for `feature` in `file`; registers the import. */
  private localName(file: SourceFile, feature: FeatureName): string {
    let names = this.localNames.get(file);
    if (!names) this.localNames.set(file, (names = new Map()));
    const cached = names.get(feature);
    if (cached) return cached;
    for (const d of file.getImportDeclarations()) {
      if (
        d.isTypeOnly() ||
        d.getModuleSpecifierValue() !== featureModule(feature)
      )
        continue;
      for (const ni of d.getNamedImports()) {
        if (ni.getName() === feature && !ni.isTypeOnly()) {
          const local = ni.getAliasNode()?.getText() ?? feature;
          names.set(feature, local);
          return local;
        }
      }
    }
    const taken = this.taken(file);
    let local: string = feature;
    for (let i = 1; taken.has(local); i++) {
      local = i === 1 ? `${feature}Feature` : `${feature}Feature${i}`;
    }
    names.set(feature, local);
    let wanted = this.newImports.get(file);
    if (!wanted) this.newImports.set(file, (wanted = new Set()));
    wanted.add(feature);
    return local;
  }

  /** Identifiers bound or referenced in `file` (not property names). */
  private taken(file: SourceFile): Set<string> {
    const cached = this.takenNames.get(file);
    if (cached) return cached;
    const out = new Set<string>();
    for (const id of file.getDescendantsOfKind(tm.SyntaxKind.Identifier)) {
      const p = id.getParent();
      if (!p) continue;
      if (tm.Node.isPropertyAccessExpression(p) && p.getNameNode() === id)
        continue;
      if (tm.Node.isQualifiedName(p) && p.getRight() === id) continue;
      if (
        (tm.Node.isPropertyAssignment(p) ||
          tm.Node.isPropertySignature(p) ||
          tm.Node.isPropertyDeclaration(p) ||
          tm.Node.isMethodDeclaration(p) ||
          tm.Node.isMethodSignature(p) ||
          tm.Node.isGetAccessorDeclaration(p) ||
          tm.Node.isSetAccessorDeclaration(p) ||
          tm.Node.isEnumMember(p)) &&
        p.getNameNode() === id
      )
        continue;
      if (tm.Node.isJsxAttribute(p)) continue;
      if (
        tm.Node.isImportSpecifier(p) &&
        p.getAliasNode() &&
        p.getNameNode() === id
      )
        continue;
      out.add(id.getText());
    }
    this.takenNames.set(file, out);
    return out;
  }

  private quoteOf(file: SourceFile): string {
    const first = file.getImportDeclarations()[0];
    return first?.getModuleSpecifier().getText().startsWith("'") ? "'" : '"';
  }

  // --------------------------------------------------------------------------
  // Edits
  // --------------------------------------------------------------------------

  private push(file: SourceFile, pos: number, end: number, text: string): void {
    const list = this.edits.get(file) ?? [];
    list.push({ pos, end, text, seq: this.seq++ });
    this.edits.set(file, list);
  }

  private insert(file: SourceFile, pos: number, text: string): void {
    this.push(file, pos, pos, text);
  }

  private replace(
    file: SourceFile,
    pos: number,
    end: number,
    text: string,
  ): void {
    this.push(file, pos, end, text);
  }

  private wrap(file: SourceFile, node: Node, callee: string): void {
    this.insert(file, node.getStart(), `${callee}(`);
    this.insert(file, node.getEnd(), ")");
  }

  /** Append properties to an object literal, keeping its layout. */
  private addProperties(
    file: SourceFile,
    obj: ObjectLiteralExpression,
    props: string[],
  ): void {
    const all = obj.getProperties();
    const text = file.getFullText();
    if (all.length === 0) {
      this.replace(
        file,
        obj.getStart(),
        obj.getEnd(),
        `{ ${props.join(", ")} }`,
      );
      return;
    }
    const last = all.at(-1)!;
    const afterLast = text.slice(last.getEnd(), obj.getEnd() - 1);
    const trailingComma = afterLast.trimStart().startsWith(",");
    const firstStart = all[0]!.getStart();
    const multiline = text.slice(obj.getStart(), firstStart).includes("\n");
    if (multiline) {
      const indent = this.indentAt(text, firstStart);
      const lines = props.map((p) => `\n${indent}${p},`).join("");
      if (trailingComma) {
        const comma = last.getEnd() + afterLast.indexOf(",") + 1;
        this.insert(file, comma, lines);
      } else {
        this.insert(file, last.getEnd(), `,${lines.slice(0, -1)}`);
      }
    } else {
      this.insert(file, last.getEnd(), `, ${props.join(", ")}`);
    }
  }

  private indentAt(text: string, pos: number): string {
    const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
    return /^[ \t]*/.exec(text.slice(lineStart, pos))![0];
  }

  private hit(node: Node, row: string, message: string, todo = false): void {
    this.hits.push({
      file: this.rel(node.getSourceFile()),
      line: node.getStartLineNumber(),
      row,
      message,
      todo,
    });
  }

  /** Queue a TODO line above the nearest line where a comment is safe. */
  private todo(node: Node, row: string, msg: string): void {
    const file = node.getSourceFile();
    const text = file.getFullText();
    let anchor: Node = node;
    for (;;) {
      const start = anchor.getStart();
      const lineStart = text.lastIndexOf("\n", start - 1) + 1;
      const parent = anchor.getParent();
      const startsLine = /^[ \t]*$/.test(text.slice(lineStart, start));
      const jsx =
        !parent ||
        tm.Node.isJsxElement(parent) ||
        tm.Node.isJsxFragment(parent) ||
        parent.getKind() === tm.SyntaxKind.JsxAttributes ||
        tm.Node.isJsxAttribute(anchor);
      if ((startsLine && !jsx) || !parent || tm.Node.isSourceFile(parent)) {
        let byLine = this.todos.get(file);
        if (!byLine) this.todos.set(file, (byLine = new Map()));
        const entry = byLine.get(lineStart) ?? {
          indent: this.indentAt(text, start),
          msgs: [],
        };
        const line = `${TODO_PREFIX} ${msg}`;
        if (!entry.msgs.includes(line)) entry.msgs.push(line);
        byLine.set(lineStart, entry);
        this.hit(anchor, row, msg, true);
        return;
      }
      anchor = parent;
    }
  }

  private render(file: SourceFile, before: string): string {
    const edits = [...(this.edits.get(file) ?? [])];
    for (const [lineStart, { indent, msgs }] of this.todos.get(file) ?? []) {
      const above = this.commentsAbove(before, lineStart);
      const fresh = msgs.filter((m) => !above.includes(`// ${m}`));
      if (fresh.length) {
        edits.push({
          pos: lineStart,
          end: lineStart,
          text: fresh.map((m) => `${indent}// ${m}\n`).join(""),
          seq: this.seq++,
        });
      }
    }
    edits.sort((a, b) => b.pos - a.pos || b.seq - a.seq);
    let out = before;
    let floor = Number.POSITIVE_INFINITY;
    for (const e of edits) {
      if (e.end > floor) continue; // overlaps an applied edit: skip
      out = out.slice(0, e.pos) + e.text + out.slice(e.end);
      floor = e.pos;
    }
    return out;
  }

  /** The contiguous `//` comment lines directly above `lineStart`. */
  private commentsAbove(text: string, lineStart: number): string[] {
    const lines = text.slice(0, lineStart).split("\n");
    lines.pop();
    const out: string[] = [];
    for (let i = lines.length - 1; i >= 0; i--) {
      const t = lines[i]!.trim();
      if (!t.startsWith("//")) break;
      out.push(t);
    }
    return out;
  }

  private short(n: Node): string {
    const t = n.getText().replace(/\s+/g, " ");
    return t.length > 40 ? `${t.slice(0, 37)}...` : t;
  }

  private rel(file: SourceFile): string {
    return relative(this.root, file.getFilePath()) || file.getBaseName();
  }
}
