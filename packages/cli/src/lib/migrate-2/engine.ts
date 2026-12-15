/**
 * `directive migrate 2` engine: reads a ts-morph project, applies the rule
 * tables in `rules.ts`, and returns the rewritten text per file. It never
 * writes; the command decides that.
 *
 * All edits are collected as text inserts/replacements against the original
 * text and applied at the end, so analysis always sees the unedited tree.
 *
 * The contract: rewrite only what can be proven; every Directive construct
 * the engine cannot fully analyse gets a `// TODO(directive-2): <reason>`
 * line above the nearest safe line; code that is not provably Directive's
 * (no `@directive-run/*` origin) is never rewritten.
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
  BRINGS,
  CONSUMER_RULES,
  CORE_MODULE,
  DATA_FORM_RULES,
  DIRECTIVE_MODULE,
  DYNAMIC_CONTAINERS,
  FEATURE_ORDER,
  type FeatureName,
  MEMBER_RULES,
  MODULE_FACTORY,
  MODULE_PARTS,
  NEXT_LINE_DIRECTIVE,
  OPTION_RULES,
  PREWRAPPED_SOURCE_HELPERS,
  READ_RULES,
  SKIPPED_EXTENSIONS,
  SYSTEM_FACTORIES,
  TODO_PREFIX,
  WORKER,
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
  /** Files the codemod cannot parse (.vue, .svelte): migrate them by hand. */
  skipped: string[];
}

export interface MigrateOptions {
  /** Project root: TODO paths are relative to it. */
  root: string;
  /** Files, directories or globs (real file system). Default: root. */
  paths?: string[];
  /** In-memory files (tests). Keys are absolute paths. */
  files?: Record<string, string>;
  /**
   * `"project"` (default): one analysis over every file, so a use the
   * codemod cannot trace to one system (rule 3) adds its feature to every
   * createSystem in the run. `"file"`: each file is migrated on its own, as
   * if run alone (other files are read for types and re-exports only), so
   * rule 3 adds a feature only to the systems that file creates. For test
   * suites, where every file builds its own systems.
   */
  scope?: MigrateScope;
}

export type MigrateScope = "project" | "file";

/** Biome's and Prettier's default line width. */
const LINE_WIDTH = 80;
const SOURCE_GLOB = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const SKIPPED_GLOB = `**/*.{${SKIPPED_EXTENSIONS.join(",")}}`;
const EXCLUDES = ["!**/node_modules/**", "!**/dist/**", "!**/*.d.ts"];
const SKIPPED_RE = new RegExp(`\\.(${SKIPPED_EXTENSIONS.join("|")})$`);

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
  let skipped: string[];
  if (options.files) {
    project = new t.Project({ useInMemoryFileSystem: true, compilerOptions });
    skipped = [];
    for (const [path, text] of Object.entries(options.files)) {
      if (SKIPPED_RE.test(path)) skipped.push(path);
      else project.createSourceFile(path, text);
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
    const targets = (
      options.paths?.length ? options.paths : [options.root]
    ).map((p) => {
      const abs = resolve(options.root, p);
      return {
        abs,
        dir: existsSync(abs) && statSync(abs).isDirectory(),
      };
    });
    project.addSourceFilesAtPaths([
      ...targets.map((x) => (x.dir ? join(x.abs, SOURCE_GLOB) : x.abs)),
      ...EXCLUDES,
    ]);
    skipped = project
      .getFileSystem()
      .globSync([
        ...targets.map((x) => (x.dir ? join(x.abs, SKIPPED_GLOB) : x.abs)),
        ...EXCLUDES,
      ])
      .filter((p) => SKIPPED_RE.test(p));
  }
  let result: Omit<MigrateResult, "skipped">;
  if (options.scope === "file") {
    result = { changed: [], hits: [], filesScanned: 0 };
    for (const file of sourceFiles(project)) {
      const one = new Migration(project, options.root, [file]).run();
      result.changed.push(...one.changed);
      result.hits.push(...one.hits);
      result.filesScanned += one.filesScanned;
    }
  } else {
    result = new Migration(project, options.root).run();
  }
  return {
    ...result,
    skipped: [...new Set(skipped)]
      .map((p) => relative(options.root, p) || p)
      .sort(),
  };
}

/** The project's source files (no .d.ts), in a stable order. */
function sourceFiles(project: Project): SourceFile[] {
  return project
    .getSourceFiles()
    .filter((f) => !f.isDeclarationFile())
    .sort((a, b) => a.getFilePath().localeCompare(b.getFilePath()));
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
  /** An adapter call (useDirective, SystemController, …) that builds a system. */
  adapter: boolean;
  /** `handleWorkerMessages(features?)`: the worker's system (WORKER). */
  worker?: boolean;
  /** The object that reaches createSystem; new features are added here. */
  options: ObjectLiteralExpression | undefined;
  /** Every option object the engine can read (incl. resolved spreads). */
  objects: ObjectLiteralExpression[];
  configured: Set<FeatureName>;
  implicit: Set<FeatureName>;
  /** Traced needs: feature -> reasons (row + text). */
  needs: Map<FeatureName, { row: string; why: string }[]>;
}

interface Use {
  row: string;
  member: string;
  node: Node;
  /** The system expression the member is read on, when there is one. */
  receiver?: Node;
}

interface Origin {
  module: string;
  name: string;
  namespace: boolean;
  /** A namespace import of a project file (barrel): look members up there. */
  barrel?: SourceFile;
}

interface Traced {
  found: Set<Factory>;
  /** Places the value escapes to that no factory can be proven for. */
  lost: Node[];
}

type DataForm = "data" | "none" | "unknown";

class Migration {
  private files: SourceFile[] = [];
  private edits = new Map<SourceFile, Edit[]>();
  private todos = new Map<
    SourceFile,
    Map<number, { indent: string; msgs: string[] }>
  >();
  private hits: MigrateHit[] = [];
  private seq = 0;
  private factories: Factory[] = [];
  private factoryByNode = new Map<Node, Factory>();
  /** Option objects to rewrite (F1/F3/F4), with F14 for adapter calls. */
  private optionObjects = new Map<ObjectLiteralExpression, boolean>();
  private globalNeeds = new Map<FeatureName, Use[]>();
  private localNames = new Map<SourceFile, Map<FeatureName, string>>();
  private newImports = new Map<SourceFile, Set<FeatureName>>();
  private takenNames = new Map<SourceFile, Set<string>>();
  private wrapped = new Set<Node>();
  private scanned = new Set<Node>();
  /** Module definitions (step 5), collected before the member scan. */
  private defs = new Set<ObjectLiteralExpression>();

  /** `only`: migrate these files (scope "file"); default every source file. */
  constructor(
    private project: Project,
    private root: string,
    private only?: SourceFile[],
  ) {}

  run(): Omit<MigrateResult, "skipped"> {
    this.files = this.only ?? sourceFiles(this.project);
    const files = this.files;
    for (const f of files) this.collectFactories(f);
    this.rewriteOptions();
    this.collectDefinitions();
    for (const f of files) this.scanMembers(f);
    for (const f of files) this.scanConsumers(f);
    this.scanDefinitions();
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
  // Step 1: system factories (createSystem and adapter calls)
  // --------------------------------------------------------------------------

  private collectFactories(file: SourceFile): void {
    const { SyntaxKind } = tm;
    const mentionsDirective = file.getFullText().includes("@directive-run/");
    const calls: (CallExpression | NewExpression)[] = [
      ...file.getDescendantsOfKind(SyntaxKind.CallExpression),
      ...file.getDescendantsOfKind(SyntaxKind.NewExpression),
    ];
    for (const call of calls) {
      const callee = call.getExpression();
      const origin = this.calleeOrigin(callee);
      if (
        origin &&
        CORE_MODULE.test(origin.module) &&
        origin.name === WORKER.handler &&
        tm.Node.isCallExpression(call)
      ) {
        this.collectWorker(call, file);
        continue;
      }
      let spec =
        origin && CORE_MODULE.test(origin.module)
          ? SYSTEM_FACTORIES.find((s) => s.name === origin.name)
          : undefined;
      const fromAdapter =
        !spec && origin ? ADAPTER_MODULE.exec(origin.module)?.[1] : undefined;
      const adapterSpec = fromAdapter
        ? ADAPTER_FACTORIES.find(
            (a) => a.adapter === fromAdapter && a.callee === origin!.name,
          )
        : undefined;
      const adapter = Boolean(adapterSpec);
      if (!spec && !adapter) {
        const simple = this.simpleName(callee);
        const named = SYSTEM_FACTORIES.find((s) => s.name === simple);
        if (!named || !tm.Node.isCallExpression(call)) continue;
        if (this.typeIsDirective(callee)) {
          spec = named;
        } else if (this.declaredInProject(callee)) {
          // The project defines this name itself (a test fake, a wrapper):
          // not Directive's, with or without arguments. Leave it alone.
          continue;
        } else {
          // A createSystem we cannot prove is Directive's: never rewrite it,
          // but flag it when it may be ours (local/aliased import, or a file
          // that already uses Directive).
          const local = !origin || /^(\.|\/|~|#|@\/)/.test(origin.module);
          if (local && mentionsDirective) {
            this.todo(
              call,
              "F1",
              `cannot prove this \`${simple}\` is Directive's createSystem; if it is, 2.0 takes history()/trace() feature values instead of \`history: true\`/\`trace: true\`, and the members it uses need their features`,
            );
          }
          continue;
        }
      }
      if (spec && !tm.Node.isCallExpression(call)) continue;
      const args = call.getArguments() as Expression[];
      const objects: ObjectLiteralExpression[] = [];
      let options: ObjectLiteralExpression | undefined;
      if (spec) {
        const arg = args[0];
        options = arg ? this.resolveObject(arg) : undefined;
        if (options) objects.push(options);
        else if (arg) {
          this.todo(
            call,
            "F1",
            `createSystem options \`${this.short(arg)}\` are not an object literal the codemod can read; if they set history, trace or zeroConfig, 2.0 takes history() / trace() from "${featureModule("history")}" / "${featureModule("trace")}"`,
          );
        }
      } else {
        // F14: only the arguments the adapter forwards to createSystem.
        for (const i of adapterSpec?.args ?? []) {
          // A spread at or before `i` hides which argument is the options.
          const spread = args
            .slice(0, i + 1)
            .find((x) => tm.Node.isSpreadElement(x));
          const a = spread ?? args[i];
          if (!a || this.isOff(a)) continue;
          const o = spread ? undefined : this.resolveObject(a);
          if (o) {
            if (!objects.includes(o)) objects.push(o);
          } else if (!adapterSpec?.orModule?.includes(i)) {
            this.todo(
              call,
              "F14",
              `${origin!.name} options \`${this.short(a)}\` are not an object literal the codemod can read; if they set history, trace or zeroConfig, 2.0 takes history() / trace() from "${featureModule("history")}" / "${featureModule("trace")}"`,
            );
          }
        }
        options = objects.find(
          (o) => this.findProp(o, "module") || this.findProp(o, "modules"),
        );
      }
      const name = spec?.name ?? this.simpleName(callee) ?? "adapter";
      for (let i = 0; i < objects.length; i++) {
        for (const p of objects[i]!.getProperties()) {
          if (!tm.Node.isSpreadAssignment(p)) continue;
          const inner = this.spreadObjects(p.getExpression());
          if (inner) {
            for (const o of inner) if (!objects.includes(o)) objects.push(o);
            continue;
          }
          this.todo(
            p,
            adapter ? "F14" : "F1",
            `\`${this.short(p)}\` in ${name} options cannot be checked; if it carries history, trace or zeroConfig, 2.0 takes history() / trace() feature values`,
          );
        }
      }
      const factory: Factory = {
        call,
        file,
        name,
        adapter,
        options,
        objects,
        configured: new Set(),
        implicit: new Set(spec?.implicit ?? []),
        needs: new Map(),
      };
      for (const obj of objects) {
        if (!this.optionObjects.has(obj)) this.optionObjects.set(obj, adapter);
        this.readConfigured(factory, obj);
      }
      this.factories.push(factory);
      this.factoryByNode.set(call, factory);
    }
  }

  /**
   * Features an options object sets. A feature that brings another (Q6:
   * `trace()` brings `inspect()`) makes it implicit when it is set by a
   * literal the codemod turns into the feature call, or is that call.
   */
  private readConfigured(factory: Factory, obj: ObjectLiteralExpression): void {
    for (const p of obj.getProperties()) {
      const key = this.propName(p);
      const feature = FEATURE_ORDER.find((f) => f === key);
      if (!feature) continue;
      const init = tm.Node.isPropertyAssignment(p)
        ? p.getInitializer()
        : undefined;
      if (init && this.isOff(init)) continue;
      factory.configured.add(feature);
      const e = init ? this.strip(init) : undefined;
      if (
        e &&
        (e.getKind() === tm.SyntaxKind.TrueKeyword ||
          tm.Node.isObjectLiteralExpression(e) ||
          this.isFeatureCall(e, feature))
      ) {
        for (const x of BRINGS[feature] ?? []) factory.implicit.add(x);
      }
    }
  }

  /**
   * WORKER: `handleWorkerMessages(features?)` builds the worker's system.
   * Only predicates and dynamic can be added (in its argument); every other
   * feature is the worker's own business, so it counts as implicit.
   */
  private collectWorker(call: CallExpression, file: SourceFile): void {
    const arg = call.getArguments()[0] as Expression | undefined;
    const options = arg ? this.resolveObject(arg) : undefined;
    const factory: Factory = {
      call,
      file,
      name: WORKER.handler,
      adapter: false,
      worker: true,
      options,
      objects: options ? [options] : [],
      configured: new Set(),
      implicit: new Set(
        FEATURE_ORDER.filter((f) => !WORKER.features.includes(f)),
      ),
      needs: new Map(),
    };
    if (options) this.readConfigured(factory, options);
    this.factories.push(factory);
    this.factoryByNode.set(call, factory);
  }

  /** The worker factories a `registerWorkerModule` call in `file` feeds. */
  private workersIn(file: SourceFile): Factory[] {
    return this.factories.filter((f) => f.worker && f.file === file);
  }

  /** Is `call` a `registerWorkerModule(name, module)` from Directive? */
  private isWorkerRegister(call: Node): boolean {
    if (!tm.Node.isCallExpression(call)) return false;
    const origin = this.calleeOrigin(call.getExpression());
    return Boolean(
      origin &&
        CORE_MODULE.test(origin.module) &&
        origin.name === WORKER.register,
    );
  }

  /**
   * An untraced use in worker code: in a file whose only systems are
   * workers, or inside a module definition that reaches only workers, the
   * system is the worker's.
   */
  private workerScope(node: Node): Factory[] | undefined {
    const file = node.getSourceFile();
    const here = this.factories.filter((f) => f.file === file);
    if (here.length && here.every((f) => f.worker)) return here;
    for (let cur = node.getParent(); cur; cur = cur.getParent()) {
      if (!tm.Node.isObjectLiteralExpression(cur) || !this.defs.has(cur))
        continue;
      const { found, lost } = this.trace(cur);
      const all = [...found];
      return all.length && !lost.length && all.every((f) => f.worker)
        ? all
        : undefined;
    }
    return undefined;
  }

  // --------------------------------------------------------------------------
  // Step 2: F1, F3, F4, F14 option rewrites
  // --------------------------------------------------------------------------

  private rewriteOptions(): void {
    const { SyntaxKind } = tm;
    for (const [obj, adapter] of this.optionObjects) {
      for (const rule of OPTION_RULES) {
        const row = adapter ? "F14" : rule.row;
        const prop = this.findProp(obj, rule.key);
        if (!prop) continue;
        const shorthand = tm.Node.isShorthandPropertyAssignment(prop);
        if (!shorthand && !tm.Node.isPropertyAssignment(prop)) continue;
        const init = shorthand ? prop.getNameNode() : prop.getInitializer();
        if (!init) continue;
        const leaves = this.literalValues(init, rule.feature);
        if (!leaves) {
          this.todo(
            prop,
            row,
            shorthand
              ? `\`${rule.key}\` is not a literal; 2.0 takes ${rule.key}() from "${featureModule(rule.feature)}" (e.g. \`cond ? ${rule.key}() : undefined\`)`
              : `\`${rule.key}: ${this.short(init)}\` is not a literal; 2.0 takes ${rule.key}() from "${featureModule(rule.feature)}" (e.g. \`cond ? ${rule.key}() : undefined\`)`,
          );
          continue;
        }
        for (const leaf of leaves) {
          if (this.isOff(leaf) || this.isFeatureCall(leaf, rule.feature))
            continue;
          const where =
            leaf === this.strip(init)
              ? ""
              : leaf.getFirstAncestor((a) => a === init)
                ? " (conditional branch)"
                : " (via a helper parameter)";
          const lf = leaf.getSourceFile();
          const local = this.localName(lf, rule.feature);
          if (leaf.getKind() === SyntaxKind.TrueKeyword) {
            this.replace(lf, leaf.getStart(), leaf.getEnd(), `${local}()`);
            this.hit(
              leaf,
              row,
              `${rule.key}: true -> ${rule.key}: ${local}()${where}`,
            );
          } else {
            this.wrap(lf, leaf, local);
            this.hit(leaf, row, `${rule.key}: {…} -> ${local}({…})${where}`);
          }
        }
      }
      const zc = this.findProp(obj, ZERO_CONFIG_RULE.key);
      if (!zc) continue;
      const init = tm.Node.isPropertyAssignment(zc)
        ? zc.getInitializer()
        : undefined;
      if (init && this.isOff(init)) continue;
      if (init && this.strip(init).getKind() === SyntaxKind.TrueKeyword) {
        if (!this.findProp(obj, "history")) {
          this.todo(
            zc,
            ZERO_CONFIG_RULE.row,
            `zeroConfig no longer turns on history in development; add \`history: history()\` from "${featureModule("history")}" if you relied on it`,
          );
        }
        continue;
      }
      this.todo(
        zc,
        ZERO_CONFIG_RULE.row,
        `\`${this.short(zc)}\` is not a literal; zeroConfig no longer turns on history in development; add \`history: history()\` from "${featureModule("history")}" where you relied on it`,
      );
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
        // F9 through a cast container, as scanDynamicRegister reads it:
        // `(system.derive as any).register(…)`, `as unknown as X`,
        // `satisfies X`, `(…)` and `system.derive!.register(…)`.
        const container = rule.under ? this.strip(inner) : inner;
        if (rule.under) {
          if (
            !tm.Node.isPropertyAccessExpression(container) ||
            !rule.under.includes(container.getName())
          )
            continue;
          receiver = container.getExpression();
        }
        const cls = this.classify(receiver);
        if (cls === "none") continue;
        const label = rule.under
          ? `${(container as TsMorph.PropertyAccessExpression).getName()}.${name}`
          : name;
        const workers = cls === "untraced" ? this.workerScope(pa) : undefined;
        if (workers) {
          for (const w of workers)
            this.addNeed(w, rule.feature, rule.row, `${label} is used`);
        } else if (cls === "untraced") {
          this.addGlobal(rule.feature, {
            row: rule.row,
            member: label,
            node: pa,
            receiver,
          });
        } else {
          this.addNeed(cls, rule.feature, rule.row, `${label} is used`);
        }
      }
      this.scanDynamicRegister(pa);
      for (const rule of READ_RULES) {
        if (rule.member !== name) continue;
        const cls = this.classify(inner);
        if (cls === "none") continue;
        const f = cls === "untraced" ? undefined : cls;
        if (f?.configured.has(rule.feature)) continue;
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

  /** F13 for `system.constraints.register(id, { when: {…} })` and friends. */
  private scanDynamicRegister(pa: TsMorph.PropertyAccessExpression): void {
    const name = pa.getName();
    if (name !== "register" && name !== "assign") return;
    // `(system.derive as any).register(…)` too.
    const inner = this.strip(pa.getExpression());
    if (
      !tm.Node.isPropertyAccessExpression(inner) ||
      !DYNAMIC_CONTAINERS.includes(inner.getName())
    )
      return;
    const call = pa.getParent();
    if (!tm.Node.isCallExpression(call) || call.getExpression() !== pa) return;
    const cls = this.classify(inner.getExpression());
    if (cls === "none") return;
    const label = `${inner.getName()}.${name}()`;
    const def = call.getArguments()[1];
    if (inner.getName() === WRAP_RULES.batch.container) {
      // F12 at a later registration: the engine checks its `batch` too.
      const obj = def ? this.resolveObject(def) : undefined;
      if (obj) this.wrapBatch(obj);
      else if (def) {
        this.todo(
          call,
          WRAP_RULES.batch.row,
          `the definition passed to ${label} cannot be checked; wrap an enabled resolver \`batch\` in batch() from "${featureModule(WRAP_RULES.batch.feature)}"`,
        );
      }
      return;
    }
    const rule = DATA_FORM_RULES.find((r) => r.container === inner.getName());
    if (!rule) return;
    const obj = def ? this.resolveObject(def) : undefined;
    const form: DataForm = obj ? this.dataForm(obj, rule) : "unknown";
    if (form === "none") return;
    if (form === "unknown") {
      this.todo(
        call,
        rule.row,
        `the definition passed to ${label} cannot be checked; if it uses ${rule.what}, the system needs \`predicates: predicates()\` from "${featureModule("predicates")}"`,
      );
      return;
    }
    const member = `${rule.what} in ${label}`;
    const workers = cls === "untraced" ? this.workerScope(call) : undefined;
    if (workers) {
      for (const w of workers)
        this.addNeed(w, "predicates", rule.row, `${member} is used`);
    } else if (cls === "untraced") {
      this.addGlobal("predicates", {
        row: rule.row,
        member,
        node: call,
        receiver: inner.getExpression(),
      });
    } else {
      this.addNeed(cls, "predicates", rule.row, `${member} is used`);
    }
  }

  // --------------------------------------------------------------------------
  // Step 4: rule 6 (F17–F20) plugins, F21 helpers, F5 inspect readers
  // --------------------------------------------------------------------------

  private scanConsumers(file: SourceFile): void {
    const calls: (CallExpression | NewExpression)[] = [
      ...file.getDescendantsOfKind(tm.SyntaxKind.CallExpression),
      ...file.getDescendantsOfKind(tm.SyntaxKind.NewExpression),
    ];
    for (const call of calls) {
      const origin = this.calleeOrigin(call.getExpression());
      if (!origin || !DIRECTIVE_MODULE.test(origin.module)) continue;
      const rule = CONSUMER_RULES.find((r) => r.callee === origin.name);
      if (!rule) continue;
      // A plugin is called, never constructed.
      if (rule.kind === "plugin" && tm.Node.isNewExpression(call)) continue;
      const opts =
        rule.unless && rule.kind === "plugin"
          ? call.getArguments()[0]
          : undefined;
      const set = opts ? this.resolveObject(opts) : undefined;
      const flag =
        set && rule.unless ? this.findProp(set, rule.unless.key) : undefined;
      const flagValue =
        flag && tm.Node.isPropertyAssignment(flag)
          ? flag.getInitializer()
          : undefined;
      const skip =
        flagValue &&
        this.strip(flagValue).getKind() === tm.SyntaxKind.TrueKeyword
          ? (rule.unless?.features ?? [])
          : [];
      const label = `${tm.Node.isNewExpression(call) ? "new " : ""}${rule.callee}()`;
      for (const feature of rule.features) {
        if (skip.includes(feature)) continue;
        if (rule.kind === "plugin") {
          this.route(call, feature, rule.row, label);
          continue;
        }
        const arg = call.getArguments()[rule.arg ?? 0];
        // An object literal, or a const initialised with one, is a stub the
        // helper is pointed at, never a system: no system needs the feature
        // for it. A spread could carry a system's parts, so it does not count.
        const stub = arg ? this.resolveObject(arg) : undefined;
        if (
          stub &&
          !stub.getProperties().some((p) => tm.Node.isSpreadAssignment(p))
        ) {
          continue;
        }
        const cls = arg ? this.classify(arg as Expression) : "untraced";
        if (cls === "none" || cls === "untraced") {
          this.addGlobal(feature, {
            row: rule.row,
            member: label,
            node: call,
            receiver: arg,
          });
        } else {
          this.addNeed(cls, feature, rule.row, `${label} needs it`);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 5: rule 4 (F11, F12) wrappers, rule 5 (F13) data forms
  // --------------------------------------------------------------------------

  /**
   * Module definitions are only the object literals proven to reach
   * Directive: an argument of `createModule`/`createModuleFactory` from
   * `@directive-run/core` (aliases, barrels and require followed), or the
   * `module:` / `modules:` value of a proven factory's options.
   */
  private collectDefinitions(): void {
    const defs = this.defs;
    for (const file of this.files) {
      for (const call of file.getDescendantsOfKind(
        tm.SyntaxKind.CallExpression,
      )) {
        if (this.isWorkerRegister(call)) {
          this.collectWorkerModule(call);
          continue;
        }
        const origin = this.calleeOrigin(call.getExpression());
        if (
          !origin ||
          !CORE_MODULE.test(origin.module) ||
          !MODULE_FACTORY.test(origin.name)
        )
          continue;
        // createModule(id, definition): argument 1 is the name whatever its
        // expression kind; createModuleFactory(definition) has no name.
        const args = call.getArguments();
        const named = origin.name === "createModule" && args.length >= 2;
        const arg = named ? args[1] : args[0];
        if (!arg) continue;
        const s = this.strip(arg);
        if (
          !named &&
          (tm.Node.isStringLiteral(s) ||
            tm.Node.isNoSubstitutionTemplateLiteral(s) ||
            tm.Node.isTemplateExpression(s))
        )
          continue;
        const obj = this.resolveObject(arg);
        if (obj) defs.add(obj);
        else {
          this.todo(
            call,
            "F13",
            `the definition passed to ${origin.name} (\`${this.short(arg)}\`) is not an object literal the codemod can read; check its sources (F11), resolver batch (F12) and data forms (F13) by hand`,
          );
        }
      }
    }
    for (const f of this.factories) {
      for (const obj of f.objects) {
        const one = this.findProp(obj, "module");
        const v = one ? this.propValueObject(one) : undefined;
        if (v && this.findProp(v, "schema")) defs.add(v);
        const many = this.findProp(obj, "modules");
        const map = many ? this.propValueObject(many) : undefined;
        for (const p of map?.getProperties() ?? []) {
          const m = this.propValueObject(p);
          if (m && this.findProp(m, "schema")) defs.add(m);
        }
      }
    }
  }

  private scanDefinitions(): void {
    for (const def of this.defs) {
      this.scanModule(def);
      this.scanTags(def);
    }
  }

  /**
   * F7: a definition that declares tags (`t.string().meta({ tags })`, or a
   * `meta: { tags }`) has them checked only when the system configures
   * meta(), and tags drive redaction, so losing the check silently is worse
   * than meta()'s bytes: add it to each createSystem the module reaches. One
   * the codemod cannot trace gets a TODO.
   */
  private scanTags(def: ObjectLiteralExpression): void {
    const tagged = def
      .getDescendantsOfKind(tm.SyntaxKind.ObjectLiteralExpression)
      .find((o) => {
        if (!this.findProp(o, "tags")) return false;
        const parent = o.getParent();
        if (tm.Node.isPropertyAssignment(parent))
          return this.propName(parent) === "meta";
        if (!tm.Node.isCallExpression(parent)) return false;
        const callee = parent.getExpression();
        return (
          tm.Node.isPropertyAccessExpression(callee) &&
          callee.getName() === "meta" &&
          parent.getArguments()[0] === o
        );
      });
    if (!tagged) return;
    const member = "tags";
    const { found, lost } = this.trace(def);
    for (const f of found)
      this.addNeed(f, "meta", "F7", `${member} are declared`);
    if (!found.size || lost.length) {
      this.todo(
        def,
        "F7",
        `this module declares tags, which 2.0 checks only when the system configures meta(); add \`meta: meta()\` from "${featureModule("meta")}" to every createSystem built from it`,
      );
    }
  }

  /**
   * WORKER: `registerWorkerModule(name, module)`. A literal definition is
   * scanned like a `module:` value; a module the codemod cannot follow to a
   * `createModule` or a literal gets a TODO, as its data forms (F13) and
   * dynamic uses (F9) cannot reach the worker's features.
   */
  private collectWorkerModule(call: CallExpression): void {
    const arg = call.getArguments()[1];
    if (!arg) return;
    const obj = this.resolveObject(arg);
    if (obj) {
      if (this.findProp(obj, "schema")) this.defs.add(obj);
      return;
    }
    if (this.isModuleValue(arg)) return;
    this.todo(
      call,
      "F13",
      `the module registered here (\`${this.short(arg)}\`) cannot be checked; if it uses a data form (F13), pass \`predicates: predicates()\` from "${featureModule("predicates")}" to ${WORKER.handler}, and if its code uses the dynamic members (F9), \`dynamic: dynamic()\` from "${featureModule("dynamic")}"`,
    );
  }

  /** A `createModule*(…)` call from Directive, or a const that holds one. */
  private isModuleValue(n: Node, depth = 0): boolean {
    if (depth > 3) return false;
    const e = this.strip(n);
    if (tm.Node.isCallExpression(e)) {
      const origin = this.calleeOrigin(e.getExpression());
      return Boolean(
        origin &&
          CORE_MODULE.test(origin.module) &&
          MODULE_FACTORY.test(origin.name),
      );
    }
    if (!tm.Node.isIdentifier(e)) return false;
    return this.declsOf(e).some((d) => {
      if (!tm.Node.isVariableDeclaration(d)) return false;
      const init = d.getInitializer();
      return Boolean(init && this.isModuleValue(init, depth + 1));
    });
  }

  private scanModule(def: ObjectLiteralExpression): void {
    for (const p of def.getProperties()) {
      if (tm.Node.isSpreadAssignment(p)) {
        // A spread whose objects are all provable (a const, both branches
        // of a conditional, a same-file helper parameter's literal
        // arguments) is scanned as part of the definition.
        const parts = this.spreadObjects(p.getExpression(), 0, (arg) =>
          this.todo(
            arg,
            "F13",
            `\`${this.short(arg)}\` reaches a module definition as \`${this.short(p)}\` and cannot be checked; check the sources (F11), resolver batch (F12) and data forms (F13) it holds by hand`,
          ),
        );
        if (parts) {
          for (const part of parts) {
            if (this.scanned.has(part)) continue;
            this.scanned.add(part);
            this.scanModule(part);
          }
          continue;
        }
        this.todo(
          p,
          "F13",
          `\`${this.short(p)}\` in a module definition cannot be checked; check the sources (F11), resolver batch (F12) and data forms (F13) it holds by hand`,
        );
        continue;
      }
      const key = this.propName(p);
      if (!key || !MODULE_PARTS.includes(key)) continue;
      if (tm.Node.isMethodDeclaration(p)) continue;
      const containers = this.containerObjects(p, key);
      if (!containers) {
        this.todo(p, this.partRow(key), this.partHint(key, `\`${key}\``));
        continue;
      }
      for (const container of containers) this.scanPart(container, key);
    }
  }

  /**
   * The object literals a definition part's value can be: an object literal
   * or a `const` holding one, both sides of a conditional or of `??` / `||`,
   * or the literal arguments of a same-file helper parameter (spreadObjects).
   * Undefined when any is not provable.
   */
  private containerObjects(
    p: Node,
    key: string,
  ): ObjectLiteralExpression[] | undefined {
    const value = this.propValue(p);
    if (!value) return undefined;
    const one = this.resolveObject(value);
    return one
      ? [one]
      : this.spreadObjects(value, 0, (arg) =>
          this.todo(
            arg,
            this.partRow(key),
            this.partHint(key, `\`${this.short(arg)}\` (reaching \`${key}\`)`),
          ),
        );
  }

  /** One part of a definition (`resolvers`, `sources`, …), scanned once. */
  private scanPart(container: ObjectLiteralExpression, key: string): void {
    if (this.scanned.has(container)) return;
    this.scanned.add(container);
    if (key === WRAP_RULES.sources.container) {
      this.wrapSources(container);
      return;
    }
    for (const entry of this.entryObjects(container, key)) {
      if (key === WRAP_RULES.batch.container) this.wrapBatch(entry);
      for (const rule of DATA_FORM_RULES) {
        if (rule.container !== key) continue;
        const form = this.dataForm(entry, rule);
        const prop = this.findProp(entry, rule.key);
        if (!prop || form === "none") continue;
        if (form === "unknown") {
          this.todo(
            prop,
            rule.row,
            `cannot tell whether \`${rule.key}\` is a function or data; if it is data (${rule.what}), the system needs \`predicates: predicates()\` from "${featureModule("predicates")}"`,
          );
          continue;
        }
        this.route(prop, "predicates", rule.row, rule.what);
      }
    }
  }

  private partRow(key: string): string {
    if (key === WRAP_RULES.sources.container) return WRAP_RULES.sources.row;
    if (key === WRAP_RULES.batch.container) return WRAP_RULES.batch.row;
    return "F13";
  }

  private partHint(key: string, what: string): string {
    if (key === WRAP_RULES.sources.container) {
      return `${what} in sources is not an object literal the codemod can read; wrap each def in source() from "${featureModule("source")}" (defs from @directive-run/sources or @directive-run/query are already wrapped)`;
    }
    const forms = DATA_FORM_RULES.filter((r) => r.container === key).map(
      (r) => r.what,
    );
    const parts: string[] = [];
    if (key === WRAP_RULES.batch.container) {
      parts.push(
        `wrap an enabled resolver \`batch\` in batch() from "${featureModule("batch")}"`,
      );
    }
    if (forms.length) {
      parts.push(
        `if it uses ${forms.join(" or ")}, the system needs \`predicates: predicates()\` from "${featureModule("predicates")}"`,
      );
    }
    return `${what} is not an object literal the codemod can read; ${parts.join("; ")}`;
  }

  /** Entry objects of a definition map; TODO for any entry it cannot read. */
  private entryObjects(
    container: ObjectLiteralExpression,
    key: string,
    seen = new Set<Node>(),
  ): ObjectLiteralExpression[] {
    if (seen.has(container)) return [];
    seen.add(container);
    const out: ObjectLiteralExpression[] = [];
    for (const p of container.getProperties()) {
      if (tm.Node.isSpreadAssignment(p)) {
        const inner = this.resolveObject(p.getExpression());
        if (inner) out.push(...this.entryObjects(inner, key, seen));
        else
          this.todo(
            p,
            this.partRow(key),
            this.partHint(key, `\`${this.short(p)}\` in ${key}:`),
          );
        continue;
      }
      if (tm.Node.isMethodDeclaration(p)) continue;
      const value = this.propValue(p);
      if (!value || this.isFunctionish(value)) continue;
      const obj = this.resolveObject(value);
      // Or every object it can be (both branches of a conditional, …).
      const objs = obj
        ? [obj]
        : this.spreadObjects(value, 0, (arg) =>
            this.todo(
              arg,
              this.partRow(key),
              this.partHint(
                key,
                `\`${this.short(arg)}\` (reaching ${key}.${this.propName(p) ?? "?"})`,
              ),
            ),
          );
      if (objs) out.push(...objs.filter((o) => !out.includes(o)));
      else
        this.todo(
          p,
          this.partRow(key),
          this.partHint(key, `${key}.${this.propName(p) ?? "?"}`),
        );
    }
    return out;
  }

  /** Is the `rule.key` value of a definition entry a data form? */
  private dataForm(
    entry: ObjectLiteralExpression,
    rule: (typeof DATA_FORM_RULES)[number],
  ): DataForm {
    const p = this.findProp(entry, rule.key);
    if (!p || tm.Node.isMethodDeclaration(p)) return "none";
    if (!rule.objectOnly) return "data";
    const value = this.propValue(p);
    if (!value) return "unknown";
    if (this.isFunctionish(value)) return "none";
    if (this.resolveObject(value)) return "data";
    // 1.35 sends any other non-function value down the data path too.
    return rule.literal && this.isNonFunctionLiteral(value)
      ? "data"
      : "unknown";
  }

  /** `null`, a number, string, boolean or array literal. */
  private isNonFunctionLiteral(n: Node): boolean {
    const e = this.strip(n);
    const k = e.getKind();
    return (
      k === tm.SyntaxKind.NullKeyword ||
      k === tm.SyntaxKind.TrueKeyword ||
      k === tm.SyntaxKind.FalseKeyword ||
      tm.Node.isNumericLiteral(e) ||
      tm.Node.isStringLiteral(e) ||
      tm.Node.isNoSubstitutionTemplateLiteral(e) ||
      tm.Node.isArrayLiteralExpression(e) ||
      (tm.Node.isPrefixUnaryExpression(e) &&
        tm.Node.isNumericLiteral(e.getOperand()))
    );
  }

  private wrapSources(init: ObjectLiteralExpression): void {
    const { row, feature } = WRAP_RULES.sources;
    const file = init.getSourceFile();
    for (const p of init.getProperties()) {
      const name = this.propName(p) ?? "?";
      const value = tm.Node.isPropertyAssignment(p)
        ? p.getInitializer()
        : undefined;
      if (value && tm.Node.isObjectLiteralExpression(value)) {
        if (this.wrapped.has(value)) continue;
        const local = this.localName(file, feature);
        this.wrap(file, value, local);
        this.hit(value, row, `sources.${name}: {…} -> ${local}({…})`);
        continue;
      }
      if (value && this.isFeatureCall(value, feature)) continue;
      if (value && this.isPrewrapped(value)) continue;
      // A `const` holding the def (`sources: { a: def }`): wrapped where it
      // is declared, once, however many maps use it.
      const id = value ? this.strip(value) : undefined;
      const heldInit =
        id && tm.Node.isIdentifier(id)
          ? this.declsOf(id)
              .filter((d) => tm.Node.isVariableDeclaration(d))
              .map((d) => (d as TsMorph.VariableDeclaration).getInitializer())
              .find((x) => x !== undefined)
          : undefined;
      if (
        heldInit &&
        (this.isFeatureCall(heldInit, feature) || this.isPrewrapped(heldInit))
      )
        continue;
      const held =
        id && tm.Node.isIdentifier(id) ? this.resolveObject(id) : undefined;
      if (held) {
        if (this.wrapped.has(held)) continue;
        const heldFile = held.getSourceFile();
        const local = this.localName(heldFile, feature);
        this.wrap(heldFile, held, local);
        this.hit(
          held,
          row,
          `sources.${name}: ${this.short(value!)} -> ${local}({…}) where it is declared`,
        );
        continue;
      }
      const helper = value ? this.sourceHelper(value, init) : undefined;
      if (helper) {
        for (const obj of helper.objects) {
          if (this.wrapped.has(obj)) continue;
          const local = this.localName(file, feature);
          this.wrapReturned(file, obj, local);
          this.hit(obj, row, `${helper.name}() returns {…} -> ${local}({…})`);
        }
        continue;
      }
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

  /**
   * Rule 4 for `sources: { k: helper(…) }`: a helper declared in the same
   * file, not exported, whose every return is an object literal (or already
   * source(…)), and whose every reference is a call that is a `sources:`
   * entry or an entry of `container` (the map being wrapped, which a helper
   * parameter's argument can be). Its returned literals are the defs to wrap.
   */
  private sourceHelper(
    value: Node,
    container: ObjectLiteralExpression,
  ): { name: string; objects: ObjectLiteralExpression[] } | undefined {
    const e = this.strip(value);
    if (!tm.Node.isCallExpression(e)) return undefined;
    const callee = e.getExpression();
    if (!tm.Node.isIdentifier(callee)) return undefined;
    const decls = callee.getSymbol()?.getDeclarations() ?? [];
    if (decls.length !== 1) return undefined;
    const d = decls[0]!;
    if (d.getSourceFile() !== e.getSourceFile()) return undefined;
    let fn: Node | undefined;
    let nameNode: Node | undefined;
    if (tm.Node.isFunctionDeclaration(d)) {
      if (d.isExported() || d.isDefaultExport()) return undefined;
      fn = d;
      nameNode = d.getNameNode();
    } else if (tm.Node.isVariableDeclaration(d)) {
      const list = d.getParent();
      const st = list?.getParent();
      if (
        !tm.Node.isVariableDeclarationList(list) ||
        list.getDeclarationKind() !== tm.VariableDeclarationKind.Const ||
        (tm.Node.isVariableStatement(st) && st.isExported())
      )
        return undefined;
      const v = d.getInitializer();
      if (v && this.isFunctionValue(v)) fn = this.strip(v);
      nameNode = d.getNameNode();
    }
    if (!fn || !nameNode || !tm.Node.isIdentifier(nameNode)) return undefined;
    const returned = this.returnsOf(fn);
    if (!returned?.length) return undefined;
    const objects: ObjectLiteralExpression[] = [];
    for (const r of returned) {
      const x = this.strip(r);
      if (tm.Node.isObjectLiteralExpression(x)) objects.push(x);
      else if (!this.isFeatureCall(x, WRAP_RULES.sources.feature))
        return undefined;
    }
    for (const ref of nameNode.findReferencesAsNodes()) {
      if (ref === nameNode) continue;
      const call = ref.getParent();
      const entry = call?.getParent();
      const map = entry?.getParent();
      const holder = map?.getParent();
      if (
        !call ||
        !tm.Node.isCallExpression(call) ||
        call.getExpression() !== ref ||
        !tm.Node.isPropertyAssignment(entry) ||
        entry.getInitializer() !== call ||
        !tm.Node.isObjectLiteralExpression(map) ||
        (map !== container &&
          (!holder ||
            !tm.Node.isPropertyAssignment(holder) ||
            this.propName(holder) !== WRAP_RULES.sources.container))
      )
        return undefined;
    }
    return { name: nameNode.getText(), objects };
  }

  /** Wrap a returned literal; `=> ({…})` becomes `=> source({…})`. */
  private wrapReturned(
    file: SourceFile,
    obj: ObjectLiteralExpression,
    callee: string,
  ): void {
    const paren = obj.getParent();
    if (
      paren &&
      tm.Node.isParenthesizedExpression(paren) &&
      tm.Node.isArrowFunction(paren.getParent()) &&
      !this.wrapped.has(paren)
    ) {
      this.wrapped.add(obj);
      this.wrapped.add(paren);
      this.insert(file, paren.getStart(), callee);
      return;
    }
    this.wrap(file, obj, callee);
  }

  /** F12: wrap only `batch: { enabled: true, … }`; literal false is no batching. */
  private wrapBatch(
    def: ObjectLiteralExpression,
    seen = new Set<Node>(),
  ): void {
    const { row, key, feature } = WRAP_RULES.batch;
    if (seen.has(def)) return;
    seen.add(def);
    // A spread can carry `batch:` (a helper parameter's literal arguments,
    // a const, a conditional's branches); one the codemod cannot follow
    // gets a TODO rather than passing unchecked.
    for (const sp of def.getProperties()) {
      if (!tm.Node.isSpreadAssignment(sp)) continue;
      const parts = this.spreadObjects(sp.getExpression(), 0, (arg) =>
        this.todo(
          arg,
          row,
          `\`${this.short(arg)}\` reaches a resolver definition as \`${this.short(sp)}\` and cannot be checked; if it holds an enabled \`batch\`, wrap it in batch() from "${featureModule(feature)}"`,
        ),
      );
      if (parts) {
        for (const part of parts) this.wrapBatch(part, seen);
        continue;
      }
      this.todo(
        sp,
        row,
        `\`${this.short(sp)}\` in a resolver definition cannot be checked; if it holds an enabled \`batch\`, wrap it in batch() from "${featureModule(feature)}"`,
      );
    }
    const p = this.findProp(def, key);
    if (!p) return;
    const raw = tm.Node.isPropertyAssignment(p)
      ? p.getInitializer()
      : undefined;
    if (raw && (this.isOff(raw) || this.isFeatureCall(raw, feature))) return;
    const value = raw ? this.strip(raw) : undefined;
    const literal =
      value && tm.Node.isObjectLiteralExpression(value) ? value : undefined;
    const readable = literal ?? this.resolveObject(raw ?? p);
    const enabledProp = readable
      ? this.findProp(readable, "enabled")
      : undefined;
    const enabled =
      enabledProp && tm.Node.isPropertyAssignment(enabledProp)
        ? enabledProp.getInitializer()
        : undefined;
    const enabledKind = enabled ? this.strip(enabled).getKind() : undefined;
    if (enabledKind === tm.SyntaxKind.FalseKeyword) return;
    if (literal && enabledKind === tm.SyntaxKind.TrueKeyword) {
      if (this.wrapped.has(literal)) return;
      const file = literal.getSourceFile();
      const local = this.localName(file, feature);
      this.wrap(file, literal, local);
      this.hit(literal, row, `batch: {…} -> ${local}({…})`);
      return;
    }
    // The TODO sits above the whole statement, so it names the resolver.
    const owner = def.getParent();
    const id =
      owner && tm.Node.isPropertyAssignment(owner)
        ? ` \`${this.propName(owner)}\`'s`
        : "";
    this.todo(
      p,
      row,
      literal
        ? `resolver${id} \`batch\` does not set \`enabled: true\` literally; if batching is on, wrap it in batch() from "${featureModule(feature)}"`
        : `resolver${id} \`batch\` is not an object literal; wrap it in batch() from "${featureModule(feature)}" when batching is enabled`,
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
    // Rule 3: untraced uses on one function parameter get one TODO at the
    // function (library code taking a System); the rest are marked in place.
    const byParam = new Map<
      string,
      { fn: Node; param: string; uses: { feature: FeatureName; u: Use }[] }
    >();
    for (const feature of FEATURE_ORDER) {
      for (const u of this.globalNeeds.get(feature) ?? []) {
        const param = u.receiver ? this.paramOf(u.receiver) : undefined;
        if (!param) {
          this.todo(
            u.node,
            u.row,
            `${u.member} needs ${feature}() on the system it runs on; add \`${feature}: ${feature}()\` from "${featureModule(feature)}" to that createSystem`,
          );
          continue;
        }
        const g = byParam.get(param.key) ?? {
          fn: param.fn,
          param: param.name,
          uses: [],
        };
        g.uses.push({ feature, u });
        byParam.set(param.key, g);
      }
    }
    for (const g of byParam.values()) {
      const members = [...new Set(g.uses.map((x) => x.u.member))];
      const features = FEATURE_ORDER.filter((f) =>
        g.uses.some((x) => x.feature === f),
      );
      const rows = [...new Set(g.uses.map((x) => x.u.row))].join(", ");
      const adds = features
        .map((f) => `\`${f}: ${f}()\` from "${featureModule(f)}"`)
        .join(", ");
      this.todo(
        g.fn,
        rows,
        `the system passed in as \`${g.param}\` uses ${members.join(", ")}; every createSystem whose system reaches here needs ${adds}`,
      );
    }
    for (const feature of FEATURE_ORDER) {
      const uses = this.globalNeeds.get(feature);
      if (!uses?.length) continue;
      if (this.factories.length === 0) continue;
      // … and the feature is added to every system, with a TODO.
      const first = uses
        .map((u) => ({ u, file: this.rel(u.node.getSourceFile()) }))
        .sort(
          (a, b) =>
            a.file.localeCompare(b.file) ||
            a.u.node.getStart() - b.u.node.getStart(),
        )[0]!;
      const reason = `added ${feature}() because ${first.u.member} is used in ${first.file}${uses.length > 1 ? ` (and ${uses.length - 1} more)` : ""} and could not be traced to one system; remove if this system never uses it`;
      for (const f of this.factories) want(f, feature, reason);
    }

    const addedTo = new Map<ObjectLiteralExpression, Set<FeatureName>>();
    for (const [f, features] of added) {
      const ordered = FEATURE_ORDER.filter((x) => features.has(x));
      const rows = (feature: FeatureName) =>
        [...new Set((f.needs.get(feature) ?? []).map((r) => r.row))].join(", ");
      if (!f.options && f.worker && !f.call.getArguments().length) {
        const file = f.file;
        const close = f.call.getLastChildByKind(tm.SyntaxKind.CloseParenToken);
        if (close) {
          const props = ordered.map(
            (x) => `${x}: ${this.localName(file, x)}()`,
          );
          this.insert(file, close.getStart(), `{ ${props.join(", ")} }`);
          for (const x of ordered) {
            const todo = features.get(x);
            if (todo) this.todo(f.call, rows(x) || "rule 3", todo);
            else this.hit(f.call, rows(x), `added ${x}()`);
          }
          continue;
        }
      }
      if (!f.options) {
        const list = ordered.map((x) => `${x}()`).join(", ");
        this.todo(
          f.call,
          rows(ordered[0]!) || "F5",
          f.adapter
            ? `the system this ${f.name} builds needs ${list}; pass createSystem options with them (e.g. \`{ module, ${ordered[0]}: ${ordered[0]}() }\`) or add them by hand`
            : f.worker
              ? `the worker's system needs ${list} but the features passed to ${f.name} are not an object literal; add \`${ordered.map((x) => `${x}: ${x}()`).join(", ")}\` (from "${featureModule(ordered[0]!)}"${ordered.length > 1 ? ", …" : ""}) by hand`
              : `this system needs ${list} but its options are not an object literal; add them by hand`,
        );
        continue;
      }
      const file = f.options.getSourceFile();
      let done = addedTo.get(f.options);
      if (!done) addedTo.set(f.options, (done = new Set()));
      const fresh = ordered.filter(
        (x) => !done.has(x) && !this.findProp(f.options!, x),
      );
      for (const x of fresh) done.add(x);
      if (fresh.length) {
        this.addProperties(
          file,
          f.options,
          fresh.map((x) => `${x}: ${this.localName(file, x)}()`),
        );
      }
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
    const eol = this.eol(file);
    // CommonJS file (no imports, top-level requires): add requires, not imports.
    const requires = file.getImportDeclarations().length
      ? []
      : file
          .getVariableStatements()
          .filter((st) =>
            st
              .getDeclarations()
              .some((d) => this.requireOf(d.getInitializer()) !== undefined),
          );
    // A file that loads Directive only through top-level
    // `const { … } = await import("@directive-run/…")` (it mocks or sets up
    // the environment first) gets its feature imports the same way, right
    // after those, so they load at the same point.
    const dynamic = file
      .getImportDeclarations()
      .some((d) => DIRECTIVE_MODULE.test(d.getModuleSpecifierValue()))
      ? []
      : file.getVariableStatements().filter((st) =>
          st.getDeclarations().some((d) => {
            const m = this.importCallOf(d.getInitializer());
            return m !== undefined && DIRECTIVE_MODULE.test(m);
          }),
        );
    const fresh: string[] = [];
    const freshImports: { module: string; line: string }[] = [];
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
      } else if (requires.length) {
        const binding = local === feature ? feature : `${feature}: ${local}`;
        fresh.push(
          `const { ${binding} } = require(${quote}${featureModule(feature)}${quote});`,
        );
      } else if (dynamic.length) {
        const binding = local === feature ? feature : `${feature}: ${local}`;
        fresh.push(
          `const { ${binding} } = await import(${quote}${featureModule(feature)}${quote});`,
        );
      } else {
        const module = featureModule(feature);
        const line = `import { ${spec} } from ${quote}${module}${quote};`;
        fresh.push(line);
        freshImports.push({ module, line });
      }
    }
    if (!fresh.length) return;
    const after = requires.at(-1) ?? dynamic.at(-1);
    if (after) {
      this.insert(file, after.getEnd(), `${eol}${fresh.join(eol)}`);
      return;
    }
    const imports = file.getImportDeclarations();
    if (imports.length) {
      this.placeImports(file, imports, freshImports, eol);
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
    if (pos > 0) this.insert(file, pos, `${eol}${fresh.join(eol)}`);
    else {
      const text = file.getFullText();
      const shebang = text.startsWith("#!") ? text.indexOf("\n") + 1 : 0;
      this.insert(file, shebang, `${fresh.join(eol)}${eol}`);
    }
  }

  /**
   * New imports go in sorted order among the file's @directive-run imports
   * (else after its last package import, else before its relative ones),
   * where an import sorter expects them.
   */
  private placeImports(
    file: SourceFile,
    imports: TsMorph.ImportDeclaration[],
    fresh: { module: string; line: string }[],
    eol: string,
  ): void {
    const ours = imports.filter((d) =>
      DIRECTIVE_MODULE.test(d.getModuleSpecifierValue()),
    );
    const packages = imports.filter(
      (d) => !/^[./]/.test(d.getModuleSpecifierValue()),
    );
    const sorted = [...fresh].sort((a, b) =>
      a.module < b.module ? -1 : a.module > b.module ? 1 : 0,
    );
    for (const { module, line } of sorted) {
      const after = ours.length
        ? ours.filter((d) => d.getModuleSpecifierValue() <= module).at(-1)
        : packages.at(-1);
      if (after) this.insert(file, after.getEnd(), `${eol}${line}`);
      else {
        const before = ours[0] ?? imports[0]!;
        this.insert(file, before.getStart(), `${line}${eol}`);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Tracing
  // --------------------------------------------------------------------------

  /**
   * Send a need found at `node` to the systems it reaches: traced systems
   * get it; if it also escapes somewhere untraceable the site gets a TODO;
   * if nothing traces it falls back to rule 3.
   */
  private route(
    node: Node,
    feature: FeatureName,
    row: string,
    member: string,
  ): void {
    const { found, lost } = this.trace(node);
    for (const f of found) this.addNeed(f, feature, row, `${member} is used`);
    if (!found.size) {
      this.addGlobal(feature, { row, member, node });
      return;
    }
    if (lost.length) {
      const where = [...new Set(lost.map((n) => this.rel(n.getSourceFile())))]
        .sort()
        .join(", ");
      this.todo(
        node,
        row,
        `${member} also reaches code the codemod cannot trace (in ${where}); add \`${feature}: ${feature}()\` from "${featureModule(feature)}" to every system built from it`,
      );
    }
  }

  /**
   * Which factories receive `node`? Walks up to the nearest factory call
   * (inline use) or variable declaration (then follows every reference).
   * References that reach no factory are reported in `lost`.
   */
  private trace(node: Node, depth = 0, seen = new Set<Node>()): Traced {
    const found = new Set<Factory>();
    const lost: Node[] = [];
    if (depth > 4) return { found, lost: [node] };
    for (let cur = node.getParent(); cur; cur = cur.getParent()) {
      const f = this.factoryByNode.get(cur);
      if (f) {
        found.add(f);
        return { found, lost };
      }
      if (this.isWorkerRegister(cur)) {
        const workers = this.workersIn(cur.getSourceFile());
        for (const w of workers) found.add(w);
        return { found, lost: workers.length ? lost : [node] };
      }
      if (tm.Node.isVariableDeclaration(cur)) {
        const nameNode = cur.getNameNode();
        if (!tm.Node.isIdentifier(nameNode)) return { found, lost: [node] };
        if (seen.has(cur)) return { found, lost };
        seen.add(cur);
        for (const ref of nameNode.findReferencesAsNodes()) {
          if (ref === nameNode || this.isPassiveRef(ref)) continue;
          const r = this.trace(ref, depth + 1, seen);
          for (const x of r.found) found.add(x);
          lost.push(...r.lost);
        }
        if (!found.size && !lost.length) lost.push(node);
        return { found, lost };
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
        return { found, lost: [node] };
    }
    return { found, lost: [node] };
  }

  /**
   * The function parameter a system expression comes from: the parameter
   * itself (plain or destructured `{ system }`), a property of one
   * (`ctx.system`), or a `const { system } = opts` of one. `key` groups
   * uses of the same value; `fn` declares the parameter.
   */
  private paramOf(
    receiver: Node,
    depth = 0,
  ): { key: string; fn: Node; name: string } | undefined {
    if (depth > 3) return undefined;
    const e = this.strip(receiver);
    if (tm.Node.isPropertyAccessExpression(e)) {
      const root = this.paramOf(e.getExpression(), depth + 1);
      return root
        ? { key: `${root.key}.${e.getName()}`, fn: root.fn, name: e.getText() }
        : undefined;
    }
    if (!tm.Node.isIdentifier(e)) return undefined;
    for (const d of this.declsOf(e)) {
      const p = tm.Node.isParameterDeclaration(d)
        ? d
        : tm.Node.isBindingElement(d)
          ? d.getFirstAncestorByKind(tm.SyntaxKind.Parameter)
          : undefined;
      const fn = p?.getParent();
      if (p && fn) {
        const key = `${this.rel(d.getSourceFile())}:${d.getStart()}`;
        return { key, fn, name: e.getText() };
      }
      if (!tm.Node.isBindingElement(d)) continue;
      const vd = d.getFirstAncestorByKind(tm.SyntaxKind.VariableDeclaration);
      const init = vd?.getInitializer();
      const prop = d.getPropertyNameNode()?.getText() ?? d.getName();
      const from = init ? this.paramOf(init, depth + 1) : undefined;
      if (from && tm.Node.isObjectBindingPattern(d.getParent())) {
        return { key: `${from.key}.${prop}`, fn: from.fn, name: e.getText() };
      }
    }
    return undefined;
  }

  /** Import/export bindings and type positions do not pass a value on. */
  private isPassiveRef(ref: Node): boolean {
    const p = ref.getParent();
    if (
      p &&
      (tm.Node.isImportSpecifier(p) ||
        tm.Node.isExportSpecifier(p) ||
        tm.Node.isImportClause(p) ||
        tm.Node.isNamespaceImport(p))
    )
      return true;
    return Boolean(ref.getFirstAncestorByKind(tm.SyntaxKind.TypeQuery));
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
        const f = init ? this.factoryOf(init) : undefined;
        if (f) return f;
      }
    }
    return this.looksLikeSystem(e) ? "untraced" : "none";
  }

  /**
   * The traced factory an expression evaluates to: a factory call itself,
   * or a call to a project function (followed through imports) whose every
   * return is one and the same traced factory call.
   */
  private factoryOf(init: Node, depth = 0): Factory | undefined {
    const e = this.strip(init);
    const direct = this.factoryByNode.get(e);
    if (direct) return direct;
    if (depth > 2 || !tm.Node.isCallExpression(e)) return undefined;
    const callee = e.getExpression();
    const target = tm.Node.isPropertyAccessExpression(callee)
      ? callee.getNameNode()
      : callee;
    if (!tm.Node.isIdentifier(target)) return undefined;
    let sym = target.getSymbol();
    if (sym?.isAlias()) sym = sym.getAliasedSymbol() ?? sym;
    const decls = sym?.getDeclarations() ?? [];
    if (decls.length !== 1) return undefined;
    const d = decls[0]!;
    if (!this.files.includes(d.getSourceFile())) return undefined;
    let fn: Node | undefined;
    if (tm.Node.isFunctionDeclaration(d)) fn = d;
    else if (tm.Node.isVariableDeclaration(d)) {
      const v = d.getInitializer();
      if (v && this.isFunctionValue(v)) fn = this.strip(v);
    }
    if (!fn) return undefined;
    const returned = this.returnsOf(fn);
    if (!returned?.length) return undefined;
    let out: Factory | undefined;
    for (const r of returned) {
      const f = this.factoryOf(r, depth + 1) ?? this.factoryOfConst(r);
      if (!f || (out && out !== f)) return undefined;
      out = f;
    }
    return out;
  }

  /** `const s = createSystem(…); return s;` */
  private factoryOfConst(n: Node): Factory | undefined {
    const e = this.strip(n);
    if (!tm.Node.isIdentifier(e)) return undefined;
    for (const d of this.declsOf(e)) {
      if (!tm.Node.isVariableDeclaration(d)) continue;
      const init = d.getInitializer();
      const f = init ? this.factoryByNode.get(this.strip(init)) : undefined;
      if (f) return f;
    }
    return undefined;
  }

  /**
   * Returned expressions of a function (nested functions excluded), or
   * undefined when a path returns nothing.
   */
  private returnsOf(fn: Node): Node[] | undefined {
    if (
      !tm.Node.isFunctionDeclaration(fn) &&
      !tm.Node.isArrowFunction(fn) &&
      !tm.Node.isFunctionExpression(fn)
    )
      return undefined;
    const body = fn.getBody();
    if (!body) return undefined;
    if (!tm.Node.isBlock(body)) return [body];
    const out: Node[] = [];
    let bare = false;
    body.forEachDescendant((n, traversal) => {
      if (
        tm.Node.isFunctionDeclaration(n) ||
        tm.Node.isArrowFunction(n) ||
        tm.Node.isFunctionExpression(n) ||
        tm.Node.isMethodDeclaration(n) ||
        tm.Node.isClassDeclaration(n) ||
        tm.Node.isClassExpression(n)
      ) {
        traversal.skip();
        return;
      }
      if (tm.Node.isReturnStatement(n)) {
        const x = n.getExpression();
        if (x) out.push(x);
        else bare = true;
      }
    });
    return bare ? undefined : out;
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
  // Origins and values
  // --------------------------------------------------------------------------

  /**
   * Where a callee comes from: direct and aliased imports, namespace
   * imports, re-exports through project barrels (`export { x } from`,
   * `export * from`), and CommonJS `require`.
   */
  private calleeOrigin(callee: Node): Origin | undefined {
    if (tm.Node.isIdentifier(callee)) {
      const o = this.originOf(callee);
      return o && !o.namespace ? o : undefined;
    }
    if (tm.Node.isPropertyAccessExpression(callee)) {
      const ns = callee.getExpression();
      if (!tm.Node.isIdentifier(ns)) return undefined;
      const o = this.originOf(ns);
      if (!o?.namespace) return undefined;
      const member = callee.getName();
      if (o.barrel) return this.exportOf(o.barrel, member, 1);
      return { module: o.module, name: member, namespace: false };
    }
    return undefined;
  }

  private originOf(id: TsMorph.Identifier): Origin | undefined {
    for (const d of id.getSymbol()?.getDeclarations() ?? []) {
      const o = this.originOfDecl(d, 0);
      if (o) return o;
    }
    return undefined;
  }

  private originOfDecl(d: Node, depth: number): Origin | undefined {
    if (tm.Node.isImportSpecifier(d)) {
      const decl = d.getImportDeclaration();
      const module = decl.getModuleSpecifierValue();
      const name = d.getName();
      if (DIRECTIVE_MODULE.test(module)) {
        return { module, name, namespace: false };
      }
      const sf = decl.getModuleSpecifierSourceFile();
      return (
        (sf ? this.exportOf(sf, name, depth + 1) : undefined) ?? {
          module,
          name,
          namespace: false,
        }
      );
    }
    if (tm.Node.isNamespaceImport(d)) {
      const decl = d.getFirstAncestorByKind(tm.SyntaxKind.ImportDeclaration);
      if (!decl) return undefined;
      const module = decl.getModuleSpecifierValue();
      const sf = DIRECTIVE_MODULE.test(module)
        ? undefined
        : decl.getModuleSpecifierSourceFile();
      return { module, name: d.getName(), namespace: true, barrel: sf };
    }
    if (tm.Node.isBindingElement(d)) {
      const vd = d.getFirstAncestorByKind(tm.SyntaxKind.VariableDeclaration);
      const module = vd ? this.moduleOf(vd.getInitializer()) : undefined;
      if (!module) return undefined;
      const name = d.getPropertyNameNode()?.getText() ?? d.getName();
      return { module, name, namespace: false };
    }
    if (tm.Node.isVariableDeclaration(d)) {
      const module = this.moduleOf(d.getInitializer());
      if (!module || !tm.Node.isIdentifier(d.getNameNode())) return undefined;
      return { module, name: d.getName(), namespace: true };
    }
    return undefined;
  }

  /** Follow `name` through a project file's re-exports. */
  private exportOf(
    sf: SourceFile,
    name: string,
    depth: number,
  ): Origin | undefined {
    if (depth > 5) return undefined;
    for (const ed of sf.getExportDeclarations()) {
      const spec = ed.getModuleSpecifierValue();
      const named = ed.getNamedExports();
      if (named.length) {
        for (const ne of named) {
          if ((ne.getAliasNode()?.getText() ?? ne.getName()) !== name) continue;
          const orig = ne.getName();
          if (spec) {
            if (DIRECTIVE_MODULE.test(spec)) {
              return { module: spec, name: orig, namespace: false };
            }
            const next = ed.getModuleSpecifierSourceFile();
            return next ? this.exportOf(next, orig, depth + 1) : undefined;
          }
          for (const d of ne.getLocalTargetDeclarations()) {
            const o = this.originOfDecl(d, depth + 1);
            if (o) return o;
          }
          return undefined;
        }
      } else if (spec && !ed.getNamespaceExport()) {
        if (DIRECTIVE_MODULE.test(spec)) {
          return { module: spec, name, namespace: false };
        }
        const next = ed.getModuleSpecifierSourceFile();
        const o = next ? this.exportOf(next, name, depth + 1) : undefined;
        if (o) return o;
      }
    }
    return undefined;
  }

  /**
   * The module a binding's initializer loads: `require("<module>")` or a
   * dynamic `await import("<module>")` (a test file that imports Directive
   * after mocking, a production-build test), so
   * `const { createSystem } = await import("@directive-run/core")` is
   * Directive's createSystem exactly as the static import is.
   */
  private moduleOf(init: Node | undefined): string | undefined {
    return this.requireOf(init) ?? this.importCallOf(init);
  }

  /** `await import("<module>")` (or the bare `import("<module>")`) → the module. */
  private importCallOf(init: Node | undefined): string | undefined {
    if (!init) return undefined;
    const e = this.strip(init);
    if (!tm.Node.isCallExpression(e)) return undefined;
    if (e.getExpression().getKind() !== tm.SyntaxKind.ImportKeyword)
      return undefined;
    const arg = e.getArguments()[0];
    return arg &&
      (tm.Node.isStringLiteral(arg) ||
        tm.Node.isNoSubstitutionTemplateLiteral(arg))
      ? arg.getLiteralValue()
      : undefined;
  }

  /** `require("<module>")` → the module string. */
  private requireOf(init: Node | undefined): string | undefined {
    if (!init) return undefined;
    const e = this.strip(init);
    if (!tm.Node.isCallExpression(e)) return undefined;
    const callee = e.getExpression();
    const arg = e.getArguments()[0];
    if (
      !tm.Node.isIdentifier(callee) ||
      callee.getText() !== "require" ||
      !arg ||
      !tm.Node.isStringLiteral(arg)
    )
      return undefined;
    return arg.getLiteralValue();
  }

  /** The type checker says this callee is declared inside @directive-run/core. */
  private typeIsDirective(callee: Node): boolean {
    try {
      const target = tm.Node.isPropertyAccessExpression(callee)
        ? callee.getNameNode()
        : callee;
      let sym = target.getSymbol();
      if (sym?.isAlias()) sym = sym.getAliasedSymbol() ?? sym;
      return (sym?.getDeclarations() ?? []).some((d) =>
        /[\\/]@directive-run[\\/]core[\\/]/.test(
          d.getSourceFile().getFilePath(),
        ),
      );
    } catch {
      return false;
    }
  }

  /**
   * The callee resolves (through imports, aliases and barrels) to a
   * function or class the project declares itself (not an alias of
   * another value), so it is not Directive's export.
   */
  private declaredInProject(callee: Node): boolean {
    try {
      const target = tm.Node.isPropertyAccessExpression(callee)
        ? callee.getNameNode()
        : callee;
      let sym = target.getSymbol();
      if (sym?.isAlias()) sym = sym.getAliasedSymbol() ?? sym;
      return (sym?.getDeclarations() ?? []).some(
        (d) =>
          this.files.includes(d.getSourceFile()) &&
          (tm.Node.isFunctionDeclaration(d) ||
            tm.Node.isClassDeclaration(d) ||
            (tm.Node.isVariableDeclaration(d) &&
              this.isFunctionValue(d.getInitializer() ?? d))),
      );
    } catch {
      return false;
    }
  }

  private simpleName(callee: Node): string | undefined {
    if (tm.Node.isIdentifier(callee)) return callee.getText();
    if (tm.Node.isPropertyAccessExpression(callee)) return callee.getName();
    return undefined;
  }

  /** Declarations an identifier refers to (shorthand values, aliases followed). */
  private declsOf(id: TsMorph.Identifier): Node[] {
    const parent = id.getParent();
    if (
      parent &&
      tm.Node.isShorthandPropertyAssignment(parent) &&
      parent.getNameNode() === id
    ) {
      try {
        return id.getDefinitionNodes();
      } catch {
        return [];
      }
    }
    let sym = id.getSymbol();
    if (sym?.isAlias()) sym = sym.getAliasedSymbol() ?? sym;
    return sym?.getDeclarations() ?? [];
  }

  /** An object literal, or a `const` whose initializer is one. */
  private resolveObject(
    n: Node,
    depth = 0,
  ): ObjectLiteralExpression | undefined {
    if (depth > 3) return undefined;
    const e = this.strip(n);
    if (tm.Node.isObjectLiteralExpression(e)) return e;
    if (!tm.Node.isIdentifier(e)) return undefined;
    for (const d of this.declsOf(e)) {
      if (!tm.Node.isVariableDeclaration(d)) continue;
      const list = d.getParent();
      if (
        !tm.Node.isVariableDeclarationList(list) ||
        list.getDeclarationKind() !== tm.VariableDeclarationKind.Const
      )
        continue;
      const init = d.getInitializer();
      const obj = init ? this.resolveObject(init, depth + 1) : undefined;
      if (obj) return obj;
    }
    return undefined;
  }

  /**
   * Every value an option can take, when each is a literal the rules know
   * (`true`, an object literal, off, or the feature call already): the
   * value itself, both branches of a conditional, or, for a parameter of a
   * same-file helper that passes it straight into the options, the
   * literal arguments at every call (and its default). Undefined when any
   * value is not provable.
   */
  private literalValues(
    value: Node,
    feature: FeatureName,
    depth = 0,
  ): Node[] | undefined {
    if (depth > 3) return undefined;
    const e = this.strip(value);
    if (
      this.isOff(e) ||
      this.isFeatureCall(e, feature) ||
      e.getKind() === tm.SyntaxKind.TrueKeyword ||
      tm.Node.isObjectLiteralExpression(e)
    )
      return [e];
    if (tm.Node.isConditionalExpression(e)) {
      const a = this.literalValues(e.getWhenTrue(), feature, depth + 1);
      const b = a && this.literalValues(e.getWhenFalse(), feature, depth + 1);
      return a && b ? [...a, ...b] : undefined;
    }
    if (!tm.Node.isIdentifier(e)) return undefined;
    const args = this.helperArguments(e, false);
    if (!args) return undefined;
    const out: Node[] = [];
    for (const arg of args) {
      const v = this.literalValues(arg, feature, depth + 1);
      if (!v) return undefined;
      out.push(...v);
    }
    return out;
  }

  /**
   * The object literals a spread in createSystem options can carry: a
   * `const` object, both branches of a conditional (`...(x ? { a } : {})`),
   * or the literal arguments of a same-file helper parameter. Off values
   * spread nothing. Undefined when any is not provable; with `onUnknown`
   * (a definition part), a helper argument that is not is handed to it.
   */
  private spreadObjects(
    value: Node,
    depth = 0,
    onUnknown?: (arg: Node) => void,
  ): ObjectLiteralExpression[] | undefined {
    if (depth > 3) return undefined;
    const obj = this.resolveObject(value);
    if (obj) return [obj];
    const e = this.strip(value);
    if (this.isOff(e)) return [];
    if (tm.Node.isConditionalExpression(e)) {
      const a = this.spreadObjects(e.getWhenTrue(), depth + 1, onUnknown);
      const b = a && this.spreadObjects(e.getWhenFalse(), depth + 1, onUnknown);
      return a && b ? [...a, ...b] : undefined;
    }
    if (
      tm.Node.isBinaryExpression(e) &&
      [tm.SyntaxKind.QuestionQuestionToken, tm.SyntaxKind.BarBarToken].includes(
        e.getOperatorToken().getKind(),
      )
    ) {
      const a = this.spreadObjects(e.getLeft(), depth + 1, onUnknown);
      const b = a && this.spreadObjects(e.getRight(), depth + 1, onUnknown);
      return a && b ? [...a, ...b.filter((o) => !a.includes(o))] : undefined;
    }
    if (!tm.Node.isIdentifier(e)) return undefined;
    // In a definition (onUnknown given) the parameter may have other uses,
    // and an argument the codemod cannot follow gets its own TODO at the
    // call instead of costing the helper's every other call.
    const args = this.helperArguments(e, true, Boolean(onUnknown));
    if (!args) return undefined;
    const out: ObjectLiteralExpression[] = [];
    for (const arg of args) {
      const v = this.spreadObjects(arg, depth + 1, onUnknown);
      if (!v && onUnknown) {
        onUnknown(arg);
        continue;
      }
      if (!v) return undefined;
      for (const o of v) if (!out.includes(o)) out.push(o);
    }
    return out;
  }

  /**
   * `id` is a plain parameter of a function in this file whose only use is
   * right here (it flows straight into the options; with `shared`, one use
   * of several, for a definition part), the function is not
   * exported and is only ever called directly in its own file: the
   * arguments every call passes for it, plus its default. A call that
   * leaves it out passes `undefined` (off). The parameter's type must not
   * pin the 1.x value (none, `unknown`, `any`; `object`-like for a spread),
   * so a rewritten argument still type-checks.
   */
  private helperArguments(
    id: TsMorph.Identifier,
    spread: boolean,
    shared = false,
  ): Node[] | undefined {
    const decls = this.declsOf(id);
    if (decls.length !== 1) return undefined;
    const p = decls[0]!;
    if (!tm.Node.isParameterDeclaration(p) || p.isRestParameter())
      return undefined;
    const nameNode = p.getNameNode();
    if (!tm.Node.isIdentifier(nameNode)) return undefined;
    const type = p.getTypeNode()?.getText().replace(/\s+/g, "");
    const loose = ["unknown", "any"];
    if (spread)
      loose.push("object", "Record<string,unknown>", "Record<string,any>");
    if (type !== undefined && !loose.includes(type)) return undefined;
    const fn = p.getParent();
    if (fn.getSourceFile() !== id.getSourceFile()) return undefined;
    let callee: TsMorph.Identifier | undefined;
    if (tm.Node.isFunctionDeclaration(fn)) {
      if (fn.isExported() || fn.isDefaultExport()) return undefined;
      callee = fn.getNameNode();
    } else if (
      tm.Node.isArrowFunction(fn) ||
      tm.Node.isFunctionExpression(fn)
    ) {
      let holder: Node | undefined = fn.getParent();
      while (holder && tm.Node.isParenthesizedExpression(holder))
        holder = holder.getParent();
      if (!holder || !tm.Node.isVariableDeclaration(holder)) return undefined;
      const st = holder.getVariableStatement();
      const name = holder.getNameNode();
      if (
        !st ||
        st.isExported() ||
        holder.getVariableStatement()?.getDeclarationKind() !==
          tm.VariableDeclarationKind.Const ||
        !tm.Node.isIdentifier(name)
      )
        return undefined;
      callee = name;
    }
    if (!callee) return undefined;
    // By name, not by symbol: any other use of the name (a shadowing
    // binding included) is treated as an escape, which only costs a TODO.
    const uses = this.valueRefs(fn, nameNode.getText(), nameNode);
    // Shared (a definition part): other uses may read the same arguments,
    // since what the codemod does to them there (source(), batch()) is
    // idempotent and keeps every property the 1.x object had.
    if (shared ? !uses.includes(id) : uses.length !== 1 || uses[0] !== id)
      return undefined;
    const index = (fn as TsMorph.FunctionDeclaration)
      .getParameters()
      .indexOf(p);
    const out: Node[] = [];
    const init = p.getInitializer();
    if (init) out.push(init);
    const file = id.getSourceFile();
    for (const ref of this.valueRefs(file, callee.getText(), callee)) {
      const call = ref.getParent();
      if (
        !call ||
        !tm.Node.isCallExpression(call) ||
        call.getExpression() !== ref
      )
        return undefined;
      const args = call.getArguments();
      if (args.slice(0, index + 1).some((a) => tm.Node.isSpreadElement(a)))
        return undefined;
      const arg = args[index];
      if (arg) out.push(arg);
    }
    return out;
  }

  /** Value of a property (shorthand returns its name, which resolves). */
  private propValue(p: Node): Node | undefined {
    if (tm.Node.isPropertyAssignment(p)) return p.getInitializer();
    if (tm.Node.isShorthandPropertyAssignment(p)) return p.getNameNode();
    return undefined;
  }

  private propValueObject(p: Node): ObjectLiteralExpression | undefined {
    const v = this.propValue(p);
    return v ? this.resolveObject(v) : undefined;
  }

  private isFunctionish(n: Node): boolean {
    const e = this.strip(n);
    if (this.isFunctionValue(e)) return true;
    if (!tm.Node.isIdentifier(e)) return false;
    return this.declsOf(e).some((d) => {
      if (tm.Node.isFunctionDeclaration(d)) return true;
      if (!tm.Node.isVariableDeclaration(d)) return false;
      const init = d.getInitializer();
      return Boolean(init && this.isFunctionValue(init));
    });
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
      // `<any>x`, the angle-bracket twin of `x as any` (.ts files only).
      tm.Node.isTypeAssertion(cur) ||
      tm.Node.isNonNullExpression(cur) ||
      tm.Node.isSatisfiesExpression(cur)
    ) {
      cur = cur.getExpression();
    }
    return cur;
  }

  /** A property by name, quoted keys included. */
  private findProp(
    obj: ObjectLiteralExpression,
    key: string,
  ): Node | undefined {
    return obj.getProperties().find((p) => this.propName(p) === key);
  }

  /** Direct origin of an identifier: an import or a `require` binding. */
  private importOf(
    id: TsMorph.Identifier,
  ): { module: string; name: string } | undefined {
    const o = this.originOf(id);
    return o && !o.namespace ? o : undefined;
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
    const e = this.strip(n);
    const k = e.getKind();
    return (
      k === tm.SyntaxKind.FalseKeyword ||
      k === tm.SyntaxKind.NullKeyword ||
      (tm.Node.isIdentifier(e) && e.getText() === "undefined")
    );
  }

  private isFunctionValue(n: Node): boolean {
    const e = this.strip(n);
    return tm.Node.isArrowFunction(e) || tm.Node.isFunctionExpression(e);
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
    for (const st of file.getVariableStatements()) {
      for (const d of st.getDeclarations()) {
        const pattern = d.getNameNode();
        if (
          this.moduleOf(d.getInitializer()) !== featureModule(feature) ||
          !tm.Node.isObjectBindingPattern(pattern)
        )
          continue;
        for (const el of pattern.getElements()) {
          const key = el.getPropertyNameNode()?.getText() ?? el.getName();
          if (key === feature) {
            names.set(feature, el.getName());
            return el.getName();
          }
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
      if (this.isValueRef(id)) out.add(id.getText());
    }
    this.takenNames.set(file, out);
    return out;
  }

  /** An identifier that names a binding or value (not a property name). */
  private isValueRef(id: TsMorph.Identifier): boolean {
    const p = id.getParent();
    if (!p) return false;
    if (tm.Node.isPropertyAccessExpression(p) && p.getNameNode() === id)
      return false;
    if (tm.Node.isQualifiedName(p) && p.getRight() === id) return false;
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
      return false;
    if (tm.Node.isJsxAttribute(p)) return false;
    if (
      tm.Node.isImportSpecifier(p) &&
      p.getAliasNode() &&
      p.getNameNode() === id
    )
      return false;
    return true;
  }

  /** Value identifiers named `name` inside `scope`, except `self`. */
  private valueRefs(
    scope: Node,
    name: string,
    self: Node,
  ): TsMorph.Identifier[] {
    return scope
      .getDescendantsOfKind(tm.SyntaxKind.Identifier)
      .filter((i) => i !== self && i.getText() === name && this.isValueRef(i));
  }

  private quoteOf(file: SourceFile): string {
    const first = file.getImportDeclarations()[0];
    return first?.getModuleSpecifier().getText().startsWith("'") ? "'" : '"';
  }

  /** The file's line ending; inserted lines use it. */
  private eol(file: SourceFile): string {
    return file.getFullText().includes("\r\n") ? "\r\n" : "\n";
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
    if (this.wrapped.has(node)) return;
    this.wrapped.add(node);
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
      const eol = this.eol(file);
      const lines = props.map((p) => `${eol}${indent}${p},`).join("");
      if (trailingComma) {
        const comma = last.getEnd() + afterLast.indexOf(",") + 1;
        this.insert(file, comma, lines);
      } else {
        this.insert(file, last.getEnd(), `,${lines.slice(0, -1)}`);
      }
    } else if (!this.breakObject(file, obj, props)) {
      this.insert(file, last.getEnd(), `, ${props.join(", ")}`);
    }
  }

  /**
   * A one-line object that would run past the line width once `props` are
   * added is laid out one property per line instead, the way a formatter
   * would. Only plain `{ a, b: c }` layouts (no comments between
   * properties) are re-laid; returns false to keep the one-line form.
   */
  private breakObject(
    file: SourceFile,
    obj: ObjectLiteralExpression,
    props: string[],
  ): boolean {
    const text = file.getFullText();
    const start = obj.getStart();
    const end = obj.getEnd();
    if (text.slice(start, end).includes("\n")) return false;
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const nl = text.indexOf("\n", end);
    const lineEnd = nl < 0 ? text.length : nl;
    const added = props.reduce((n, p) => n + p.length + 2, 0);
    const width = text.slice(lineStart, lineEnd).replace(/\r$/, "").length;
    if (width + added <= LINE_WIDTH) return false;
    const all = obj.getProperties();
    const gaps: [number, number][] = [[start + 1, all[0]!.getStart()]];
    for (let i = 1; i < all.length; i++) {
      gaps.push([all[i - 1]!.getEnd(), all[i]!.getStart()]);
    }
    const last = all.at(-1)!;
    const tail = text.slice(last.getEnd(), end - 1);
    if (!/^\s*,?\s*$/.test(tail)) return false;
    if (!/^\s*$/.test(text.slice(...gaps[0]!))) return false;
    if (gaps.slice(1).some(([a, b]) => !/^\s*,\s*$/.test(text.slice(a, b))))
      return false;
    const eol = this.eol(file);
    const base = this.indentAt(text, start);
    const inner = base + this.indentUnit(text);
    this.replace(file, gaps[0]![0], gaps[0]![1], `${eol}${inner}`);
    for (const [a, b] of gaps.slice(1)) {
      this.replace(file, a, b, `,${eol}${inner}`);
    }
    const added2 = props.map((p) => `,${eol}${inner}${p}`).join("");
    this.replace(file, last.getEnd(), end - 1, `${added2},${eol}${base}`);
    return true;
  }

  /** The file's indent step: a tab, or the smallest run of leading spaces. */
  private indentUnit(text: string): string {
    const m = /^(\t| +)[^\s*]/m.exec(text);
    if (m?.[1] === "\t") return "\t";
    let min = 0;
    for (const x of text.matchAll(/^( +)[^\s*]/gm)) {
      const n = x[1]!.length;
      if (n > 0 && (min === 0 || n < min)) min = n;
    }
    return " ".repeat(min || 2);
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

  /**
   * Queue a TODO line above the enclosing statement (never inside an
   * expression, so never inside an `expect(…)` argument or a JSX tree), and
   * above any next-line directive comments (eslint-disable-next-line,
   * @ts-expect-error, …) that belong to that line.
   */
  private todo(node: Node, row: string, msg: string): void {
    const file = node.getSourceFile();
    const text = file.getFullText();
    let anchor: Node = node;
    for (;;) {
      const start = anchor.getStart();
      const lineStart = text.lastIndexOf("\n", start - 1) + 1;
      const parent = anchor.getParent();
      const startsLine = /^[ \t]*$/.test(text.slice(lineStart, start));
      if (
        (startsLine && this.isStatementLine(anchor)) ||
        !parent ||
        tm.Node.isSourceFile(parent)
      ) {
        let at = lineStart;
        while (at > 0) {
          const prev = text.lastIndexOf("\n", at - 2) + 1;
          if (!NEXT_LINE_DIRECTIVE.test(text.slice(prev, at).trim())) break;
          at = prev;
        }
        let byLine = this.todos.get(file);
        if (!byLine) this.todos.set(file, (byLine = new Map()));
        const entry = byLine.get(at) ?? {
          indent: this.indentAt(text, start),
          msgs: [],
        };
        const line = `${TODO_PREFIX} ${msg}`;
        if (!entry.msgs.includes(line)) entry.msgs.push(line);
        byLine.set(at, entry);
        this.hit(anchor, row, msg, true);
        return;
      }
      anchor = parent;
    }
  }

  /**
   * A statement (or class member) a comment line can go above without
   * landing inside an expression: every function it sits in is a
   * declaration, a class member, a `const`'s value, or a callback passed
   * straight to a call that is itself a whole statement
   * (`it("…", () => { … })`, `await run(async () => { … })`). A callback
   * inside `expect(() => { … })`, an object literal or JSX is not: its
   * TODO goes above the statement that holds it.
   */
  private isStatementLine(node: Node): boolean {
    const N = tm.Node;
    const member = (n: Node) =>
      (N.isMethodDeclaration(n) ||
        N.isPropertyDeclaration(n) ||
        N.isConstructorDeclaration(n) ||
        N.isGetAccessorDeclaration(n) ||
        N.isSetAccessorDeclaration(n) ||
        N.isClassStaticBlockDeclaration(n)) &&
      N.isClassDeclaration(n.getParent());
    const container = (n: Node | undefined) =>
      !n ||
      N.isSourceFile(n) ||
      N.isBlock(n) ||
      N.isModuleBlock(n) ||
      N.isCaseClause(n) ||
      N.isDefaultClause(n);
    if (!(N.isStatement(node) && container(node.getParent())) && !member(node))
      return false;
    for (let p = node.getParent(); p; p = p.getParent()) {
      if (N.isSourceFile(p)) return true;
      if (
        N.isBlock(p) ||
        N.isModuleBlock(p) ||
        N.isCaseBlock(p) ||
        N.isCaseClause(p) ||
        N.isDefaultClause(p) ||
        N.isCatchClause(p) ||
        N.isStatement(p) ||
        N.isVariableDeclarationList(p) ||
        member(p)
      )
        continue;
      if (N.isVariableDeclaration(p)) continue;
      if (N.isArrowFunction(p) || N.isFunctionExpression(p)) {
        let up = p.getParent();
        while (up && N.isParenthesizedExpression(up)) up = up.getParent();
        if (up && N.isVariableDeclaration(up)) {
          p = up;
          continue;
        }
        if (
          up &&
          (N.isCallExpression(up) || N.isNewExpression(up)) &&
          up.getArguments().some((a) => a === p)
        ) {
          let top: Node = up;
          for (
            let q = top.getParent();
            q && (N.isAwaitExpression(q) || N.isParenthesizedExpression(q));
            q = q.getParent()
          )
            top = q;
          const holder = top.getParent();
          if (
            holder &&
            (N.isExpressionStatement(holder) ||
              N.isReturnStatement(holder) ||
              N.isExportAssignment(holder) ||
              (N.isVariableDeclaration(holder) &&
                holder.getInitializer() === top))
          ) {
            p = top;
            continue;
          }
        }
      }
      return false;
    }
    return true;
  }

  private render(file: SourceFile, before: string): string {
    const edits = [...(this.edits.get(file) ?? [])];
    const eol = this.eol(file);
    for (const [lineStart, { indent, msgs }] of this.todos.get(file) ?? []) {
      const above = this.commentsAbove(before, lineStart);
      const fresh = msgs.filter((m) => !above.includes(`// ${m}`));
      if (fresh.length) {
        edits.push({
          pos: lineStart,
          end: lineStart,
          text: fresh.map((m) => `${indent}// ${m}${eol}`).join(""),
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
