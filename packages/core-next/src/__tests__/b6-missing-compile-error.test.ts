/**
 * RFC §2.3: calling a member of a feature the system was not built with is a
 * compile error naming the import, not only a runtime `featureMissing`. Each
 * unconfigured member is typed `Missing<K>`, whose `this` is the import text
 * (src/types/features.ts). The type tests below are checked by
 * `pnpm typecheck`; the last test compiles a snippet with the TypeScript API
 * and reads the error text.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { SystemLike } from "../adapter-utils.js";
import { t } from "../api/schema-builders.js";
import { createModule, createSystem } from "../api/system.js";
import { distributable } from "../distributable.js";
import { history } from "../history.js";
import type {
  HistoryAPI,
  MetaAccessor,
  NamespacedSystem,
  SingleModuleSystem,
  SystemInspection,
} from "../index.js";
import { inspect } from "../inspect.js";
// Aliased: a binding named `meta` trips Vite's SSR rewrite of `import.meta`.
import { meta as metaFeature } from "../meta.js";
import { observe } from "../observe.js";

const schema = {
  facts: { n: t.number() },
  derivations: { double: t.number() },
};
const counter = () =>
  createModule("counter", {
    schema,
    init: (facts) => {
      facts.n = 1;
    },
    derive: { double: (facts) => facts.n * 2 },
  });
type Counter = ReturnType<typeof counter>;
const all = () => ({
  inspect: inspect(),
  observe: observe(),
  history: history(),
  meta: metaFeature(),
  distributable: distributable(),
});

describe("RFC §2.3: an unconfigured member is a compile error", () => {
  it("single-module: each call fails tsc without the feature and compiles with it", () => {
    const bare = createSystem({ module: counter() });
    const full = createSystem({ module: counter(), ...all() });
    // Never called: `pnpm typecheck` checks each @ts-expect-error below.
    const uses = () => {
      // @ts-expect-error pass inspect() from "@directive-run/core/inspect"
      bare.inspect();
      // @ts-expect-error pass observe() from "@directive-run/core/observe"
      bare.observe(() => {});
      // @ts-expect-error pass history() from "@directive-run/core/history"
      bare.history.goBack();
      // @ts-expect-error pass history() from "@directive-run/core/history"
      bare.onHistoryChange(() => {});
      // @ts-expect-error pass distributable() from "@directive-run/core/distributable"
      bare.getDistributableSnapshot();
      // @ts-expect-error pass distributable() from "@directive-run/core/distributable"
      bare.watchDistributableSnapshot({}, () => {});
      // @ts-expect-error pass meta() from "@directive-run/core/meta"
      bare.meta.constraint("id");
      const { inspect: detached } = bare;
      // @ts-expect-error pass inspect() from "@directive-run/core/inspect"
      detached();
      // Configured: as 1.35's types.
      const unmet: unknown[] = full.inspect().unmet;
      const off: () => void = full.observe(() => {});
      full.history.goBack();
      const offHistory: () => void = full.onHistoryChange(() => {});
      const snapshot: object = full.getDistributableSnapshot();
      const unwatch: () => void = full.watchDistributableSnapshot({}, () => {});
      full.meta.constraint("id");
      const { inspect: fullDetached } = full;
      fullDetached();
      return [unmet, off, offHistory, snapshot, unwatch];
    };
    expect(typeof uses).toBe("function");
    bare.destroy();
    full.destroy();
  });

  it("namespaced: each call fails tsc without the feature and compiles with it", () => {
    const bare = createSystem({ modules: { c: counter() } });
    const full = createSystem({ modules: { c: counter() }, ...all() });
    const uses = () => {
      // @ts-expect-error pass inspect() from "@directive-run/core/inspect"
      bare.inspect();
      // @ts-expect-error pass observe() from "@directive-run/core/observe"
      bare.observe(() => {});
      // @ts-expect-error pass history() from "@directive-run/core/history"
      bare.history.goBack();
      // @ts-expect-error pass history() from "@directive-run/core/history"
      bare.onHistoryChange(() => {});
      // @ts-expect-error pass distributable() from "@directive-run/core/distributable"
      bare.getDistributableSnapshot();
      // @ts-expect-error pass distributable() from "@directive-run/core/distributable"
      bare.watchDistributableSnapshot({}, () => {});
      // @ts-expect-error pass meta() from "@directive-run/core/meta"
      bare.meta.constraint("id");
      const { inspect: detached } = bare;
      // @ts-expect-error pass inspect() from "@directive-run/core/inspect"
      detached();
      const unmet: unknown[] = full.inspect().unmet;
      const off: () => void = full.observe(() => {});
      full.history.goBack();
      const offHistory: () => void = full.onHistoryChange(() => {});
      const snapshot: object = full.getDistributableSnapshot();
      const unwatch: () => void = full.watchDistributableSnapshot({}, () => {});
      full.meta.constraint("id");
      return [unmet, off, offHistory, snapshot, unwatch];
    };
    expect(typeof uses).toBe("function");
    bare.destroy();
    full.destroy();
  });

  it("a system without the slots stays assignable to the annotations and to SystemLike", () => {
    const bare = createSystem({ module: counter() });
    const bareNs = createSystem({ modules: { c: counter() } });
    const single: SingleModuleSystem<typeof schema> = bare;
    const namespaced: NamespacedSystem<{ c: Counter }> = bareNs;
    // A namespaced system was never a SystemLike (its facts have no $store).
    const like: SystemLike = bare;
    // Never called: each read throws featureMissing at runtime.
    const members = (): [HistoryAPI, MetaAccessor, () => SystemInspection] => [
      bare.history,
      bare.meta,
      bare.inspect,
    ];
    expect([single, namespaced, like, members].length).toBe(4);
    bare.destroy();
    bareNs.destroy();
  });

  it("the compile error's text names the import", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const root = join(here, "../..");
    const config = ts.parseJsonConfigFileContent(
      ts.readConfigFile(join(root, "tsconfig.json"), (path) =>
        readFileSync(path, "utf8"),
      ).config,
      ts.sys,
      root,
    );
    const options = { ...config.options, noEmit: true, types: [] };
    const probe = join(here, "missing-compile-error.probe.ts");
    const lines = [
      'import { createModule, createSystem } from "../api/system.js";',
      'import { t } from "../api/schema-builders.js";',
      'import { inspect } from "../inspect.js";',
      "const module = createModule('c', { schema: { facts: { n: t.number() }, derivations: {} }, init: (f) => { f.n = 1; } });",
      "const bare = createSystem({ module });",
      "const full = createSystem({ module, inspect: inspect() });",
      "bare.inspect();",
      "const { inspect: detached } = bare;",
      "detached();",
      "full.inspect();",
      "export {};",
    ];
    const host = ts.createCompilerHost(options);
    const read = host.getSourceFile.bind(host);
    host.getSourceFile = (name, version, ...rest) =>
      name === probe
        ? ts.createSourceFile(name, lines.join("\n"), version)
        : read(name, version, ...rest);
    const exists = host.fileExists.bind(host);
    host.fileExists = (name) => name === probe || exists(name);
    const program = ts.createProgram([probe], options, host);
    const errors = ts
      .getPreEmitDiagnostics(program, program.getSourceFile(probe))
      .map((d) => ({
        line:
          d.file && d.start !== undefined
            ? d.file.getLineAndCharacterOfPosition(d.start).line
            : -1,
        code: d.code,
        text: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
      }));
    // Two errors, on `bare.inspect()` and `detached()`; none on `full`.
    expect(errors.map((e) => [e.line, e.code])).toEqual([
      [lines.indexOf("bare.inspect();"), 2684],
      [lines.indexOf("detached();"), 2684],
    ]);
    for (const { text } of errors) {
      expect(text).toContain("pass inspect() from");
      expect(text).toContain("@directive-run/core/inspect");
    }
  }, 60_000);
});
