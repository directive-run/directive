/**
 * The check catches what it claims to catch.
 *
 * Each case tampers with a copy of the repo slice the check reads (core's
 * tests and sources, the ports and their metadata) and asserts the check
 * fails, naming the problem. The baseline proves the copy itself is clean, so
 * a failure is caused by the tamper and nothing else.
 */

import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Project, SyntaxKind } from "ts-morph";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checkCodemodTodo } from "../../lib/census.js";
import { check } from "../../lib/check.js";
import {
  CODEMOD_ENTRY,
  type V2Generation,
  checkV2,
  generateV2,
  writeV2,
} from "../../lib/v2-tests.js";

// Each case does seconds of synchronous work (a full re-classification).
// Yield a macrotask after each, so vitest's worker RPC is answered between
// cases instead of timing out behind a run of them.
afterEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
let copy: string;

const SLICE = [
  "tsconfig.base.json",
  "packages/core/src",
  "packages/core/__tests__",
  "packages/core/package.json",
  "packages/core/tsup.config.ts",
  "packages/core/tsconfig.json",
  "packages/conformance/tests",
  "packages/conformance/scripts/manifest.json",
  "packages/conformance/scripts/classification.json",
  "packages/conformance/layers.json",
  "packages/conformance/layers.rules.json",
  "packages/conformance/tsconfig.json",
  // v2/tests: the codemod's output, the codemod, and the TODO ceiling.
  "packages/conformance/v2",
  "packages/conformance/oracle-baseline.json",
  "packages/cli/src/lib/migrate-2",
];

beforeAll(() => {
  copy = mkdtempSync(join(tmpdir(), "conformance-check-"));
  for (const path of SLICE) {
    cpSync(join(repoRoot, path), join(copy, path), { recursive: true });
  }
  // The copied codemod resolves ts-morph where the real one does.
  symlinkSync(
    join(repoRoot, "packages/cli/node_modules"),
    join(copy, "packages/cli/node_modules"),
  );
});

afterAll(() => {
  rmSync(copy, { recursive: true, force: true });
});

/** Apply `edits` to the copy, run the check, then put every file back. */
function tampered(
  edits: Record<string, ((text: string) => string | null) | string>,
): string[] {
  const saved = new Map<string, string | null>();
  try {
    for (const [path, edit] of Object.entries(edits)) {
      const full = join(copy, path);
      const before = existsSync(full) ? readFileSync(full, "utf8") : null;
      saved.set(full, before);
      const after = typeof edit === "string" ? edit : edit(before ?? "");
      if (after === null) {
        rmSync(full);
      } else {
        writeFileSync(full, after);
      }
    }

    return check(copy).failures;
  } finally {
    for (const [full, before] of saved) {
      if (before === null) {
        rmSync(full, { force: true });
      } else {
        writeFileSync(full, before);
      }
    }
  }
}

const json = (path: string) =>
  JSON.parse(readFileSync(join(copy, path), "utf8"));
const replaceOnce = (from: string | RegExp, to: string) => (text: string) => {
  const out = text.replace(from, to);
  if (out === text) {
    throw new Error(`tamper did not apply: ${from}`);
  }

  return out;
};

const CLOCK = "packages/conformance/tests/core/clock.test.ts";
const PROD =
  "packages/conformance/tests/core/effect-readonly-facts-production.test.ts";
const CORE_CLOCK = "packages/core/src/core/__tests__/clock.test.ts";

describe("the conformance check", () => {
  it("passes on an untouched copy", () => {
    expect(check(copy).failures).toEqual([]);
  });

  describe("imports", () => {
    it("rejects vitest swapped for a local fake", () => {
      const failures = tampered({
        [CLOCK]: replaceOnce('from "vitest"', 'from "../../fake-vitest.js"'),
      });
      expect(failures.join("\n")).toMatch(
        /fake-vitest\.js, which is not allowed/,
      );
    });

    it("rejects core pointed at a local stub", () => {
      const failures = tampered({
        [CLOCK]: replaceOnce('from "@directive-run/core"', 'from "./stub.js"'),
      });
      expect(failures.join("\n")).toMatch(/stub\.js, which is not allowed/);
    });

    it("rejects a core import moved to another entry point", () => {
      const failures = tampered({
        [CLOCK]: replaceOnce(
          'from "@directive-run/core"',
          'from "@directive-run/core/internals"',
        ),
      });
      expect(failures.join("\n")).toMatch(/import missing or changed/);
    });

    it("rejects an added binding", () => {
      const failures = tampered({
        [CLOCK]: replaceOnce("realClock,", "realClock as rc, realClock,"),
      });
      expect(failures.join("\n")).toMatch(
        /import not in a fresh port: @directive-run\/core\|realClock as rc/,
      );
    });

    it("rejects a dropped binding", () => {
      const failures = tampered({
        [CLOCK]: replaceOnce(", virtualClock }", " }"),
      });
      expect(failures.join("\n")).toMatch(
        /import missing or changed: @directive-run\/core\|virtualClock/,
      );
    });

    it("rejects a changed dynamic import in a production test", () => {
      const failures = tampered({
        [PROD]: replaceOnce(
          'await import("@directive-run/core")',
          'await import("../../stub.js")',
        ),
      });
      const text = failures.join("\n");
      expect(text).toMatch(/import\("\.\.\/\.\.\/stub\.js"\) is not allowed/);
      expect(text).toMatch(/dynamic specifier differs/);
    });

    it("rejects a dynamic import moved to another allowed entry point", () => {
      const failures = tampered({
        [PROD]: replaceOnce(
          'await import("@directive-run/core")',
          'await import("@directive-run/core/internals")',
        ),
      });
      expect(failures.join("\n")).toMatch(/dynamic specifier differs/);
    });
  });

  describe("bodies and assertions", () => {
    it("rejects an edited assertion", () => {
      const failures = tampered({
        [CLOCK]: replaceOnce(".toBe(", ".toEqual("),
      });
      expect(failures.join("\n")).toMatch(/assertion missing or changed/);
    });

    it("rejects an added line outside the imports", () => {
      const failures = tampered({
        [CLOCK]: (text) => `${text}\nconst sneaky = 1;\n`,
      });
      expect(failures.join("\n")).toMatch(/differs from a fresh port/);
    });
  });

  describe("classification", () => {
    it("rejects a port deleted along with its manifest, layer and classification", () => {
      const out = "tests/core/clock.test.ts";
      const manifest = json("packages/conformance/scripts/manifest.json");
      delete manifest[out];
      const layers = json("packages/conformance/layers.json");
      delete layers.files[out];
      const rules = json("packages/conformance/layers.rules.json");
      delete rules.rules[out];
      const classification = json(
        "packages/conformance/scripts/classification.json",
      ).map((c: { file: string; category: string }) =>
        c.file === "src/core/__tests__/clock.test.ts"
          ? { ...c, category: "white-box" }
          : c,
      );
      const failures = tampered({
        [CLOCK]: () => null,
        "packages/conformance/scripts/manifest.json": `${JSON.stringify(manifest, null, 2)}\n`,
        "packages/conformance/layers.json": `${JSON.stringify(layers, null, 2)}\n`,
        "packages/conformance/layers.rules.json": `${JSON.stringify(rules, null, 2)}\n`,
        "packages/conformance/scripts/classification.json": `${JSON.stringify(classification, null, 2)}\n`,
      });
      const text = failures.join("\n");
      expect(text).toMatch(
        /classification\.json is stale or edited \(src\/core\/__tests__\/clock\.test\.ts\)/,
      );
      expect(text).toMatch(/tests\/core\/clock\.test\.ts is missing/);
    });

    it("rejects a file under tests/ that is not a port", () => {
      const failures = tampered({
        "packages/conformance/tests/core/extra.test.ts":
          'import { it } from "vitest";\nit("passes", () => {});\n',
      });
      expect(failures.join("\n")).toMatch(
        /tests\/core\/extra\.test\.ts is not a port/,
      );
    });

    it("rejects a port whose original now imports a private module", () => {
      const failures = tampered({
        [CORE_CLOCK]: (text) =>
          `import { createClockForTest } from "../clock-private.js";\nvoid createClockForTest;\n${text}`,
        "packages/core/src/core/clock-private.ts":
          "export const createClockForTest = () => 0;\n",
      });
      const text = failures.join("\n");
      expect(text).toMatch(/classification\.json is stale/);
      expect(text).toMatch(/tests\/core\/clock\.test\.ts is not a port/);
    });

    it("rejects a core test added since the last port", () => {
      const failures = tampered({
        "packages/core/src/core/__tests__/brand-new.test.ts":
          'import { it } from "vitest";\nit("is new", () => {});\n',
      });
      expect(failures.join("\n")).toMatch(
        /tests\/core\/brand-new\.test\.ts is missing/,
      );
    });
  });

  describe("layers", () => {
    it("rejects a pinned test lifted above its rule without a reason", () => {
      const rules = json("packages/conformance/layers.rules.json");
      rules.rules[
        "tests/core/resolver-satisfied-by-own-write.test.ts"
      ].instruments = [];
      const failures = tampered({
        "packages/conformance/layers.rules.json": `${JSON.stringify(rules, null, 2)}\n`,
      });
      expect(failures.join("\n")).toMatch(
        /resolver-satisfied-by-own-write\.test\.ts: ".*" sits at L3, above its rule L2, through option plugins/,
      );
    });

    it("rejects a hand-edited test layer", () => {
      const layers = json("packages/conformance/layers.json");
      const file = layers.files["tests/core/clock.test.ts"];
      const first = Object.keys(file.tests)[0] as string;
      file.tests[first].layer = "L0";
      const failures = tampered({
        "packages/conformance/layers.json": `${JSON.stringify(layers, null, 2)}\n`,
      });
      expect(failures.join("\n")).toMatch(
        /layers\.json entry for tests\/core\/clock\.test\.ts does not match/,
      );
    });
  });

  it("rejects typecheck paths that resolve core anywhere but its sources", () => {
    const failures = tampered({
      "packages/conformance/tsconfig.json": replaceOnce(
        '"../core/src/index.ts"',
        '"./stub.ts"',
      ),
    });
    expect(failures.join("\n")).toMatch(/tsconfig\.json must be exactly/);
  });

  it("rejects a typecheck emptied by an exclude", () => {
    const failures = tampered({
      "packages/conformance/tsconfig.json": (text) =>
        JSON.stringify({ ...JSON.parse(text), exclude: ["tests", "self"] }),
    });
    expect(failures.join("\n")).toMatch(/tsconfig\.json must be exactly/);
  });

  it("rejects strict turned off in the base config", () => {
    const failures = tampered({
      "tsconfig.base.json": replaceOnce('"strict": true', '"strict": false'),
    });
    expect(failures.join("\n")).toMatch(/must keep strict: true/);
  });
});

describe("the v2/tests check (codemod output, option A)", () => {
  const V2 = "packages/conformance/v2/tests/core";
  const SOURCES = `${V2}/sources.test.ts`;
  const L8 = `${V2}/l8-system-oracle.test.ts`;
  const V2_CLOCK = `${V2}/clock.test.ts`;
  const TODO = "packages/conformance/v2/codemodTodo.json";
  let gen: V2Generation;

  // Generating the v2 copy passed the 10 s default hook timeout on CI's loaded census.
  beforeAll(async () => {
    gen = await generateV2(copy);
  }, 120_000);

  /** Apply `edits`, run the v2 check (and the census's TODO check), undo. */
  async function v2Tampered(
    edits: Record<string, ((text: string) => string | null) | string>,
    fresh: V2Generation | "regenerate" = gen,
  ): Promise<string> {
    const saved = new Map<string, string | null>();
    try {
      for (const [path, edit] of Object.entries(edits)) {
        const full = join(copy, path);
        const before = existsSync(full) ? readFileSync(full, "utf8") : null;
        saved.set(full, before);
        const after = typeof edit === "string" ? edit : edit(before ?? "");
        if (after === null) {
          rmSync(full);
        } else {
          writeFileSync(full, after);
        }
      }
      const { failures } = await checkV2(
        copy,
        fresh === "regenerate" ? undefined : fresh,
      );

      return [
        ...failures,
        ...checkCodemodTodo(join(copy, "packages/conformance")),
      ].join("\n");
    } finally {
      for (const [full, before] of saved) {
        if (before === null) {
          rmSync(full, { force: true });
        } else {
          writeFileSync(full, before);
        }
      }
    }
  }

  it("passes on an untouched copy, and the copy is fresh", async () => {
    expect(await v2Tampered({})).toBe("");
    const regenerated = await generateV2(copy);
    expect([...regenerated.files]).toEqual([...gen.files]);
    expect(regenerated.todo).toEqual(gen.todo);
  });

  it("rejects an edited matcher in a v2 file", async () => {
    const text = await v2Tampered({
      [V2_CLOCK]: replaceOnce(".toBe(", ".toEqual("),
    });
    expect(text).toMatch(/clock\.test\.ts: assertion missing or changed/);
    expect(text).toMatch(/clock\.test\.ts differs from a fresh gen:v2/);
  });

  it("rejects a changed expected value where the subject is normalised", async () => {
    const text = await v2Tampered({
      [SOURCES]: replaceOnce(
        ").toThrowError(/dangerous key|Security/);",
        ").toThrowError(/Security/);",
      ),
    });
    expect(text).toMatch(/sources\.test\.ts: assertion missing or changed/);
  });

  it("rejects a matcher flipped where the subject is normalised", async () => {
    const text = await v2Tampered({
      [L8]: replaceOnce(
        "expect(historyOn({ zeroConfig: true, history: history() })).toBe(true);",
        "expect(historyOn({ zeroConfig: true, history: history() })).not.toBe(true);",
      ),
    });
    expect(text).toMatch(
      /l8-system-oracle\.test\.ts: assertion missing or changed: .*historyOn/,
    );
  });

  it("rejects a feature option dropped inside an assertion", async () => {
    const text = await v2Tampered({
      [L8]: replaceOnce(
        "expect(historyOn({ zeroConfig: true, history: history() })).toBe(true);",
        "expect(historyOn({ zeroConfig: true })).toBe(true);",
      ),
    });
    expect(text).toMatch(
      /l8-system-oracle\.test\.ts: assertion missing or changed/,
    );
  });

  it("rejects a deleted it()", async () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const text = await v2Tampered({
      [V2_CLOCK]: (before) => {
        const sf = project.createSourceFile("/clock.test.ts", before);
        const first = sf
          .getDescendantsOfKind(SyntaxKind.CallExpression)
          .find((c) => c.getExpression().getText() === "it");
        first?.getParentIfKindOrThrow(SyntaxKind.ExpressionStatement).remove();

        return sf.getFullText();
      },
    });
    expect(text).toMatch(
      /clock\.test\.ts: test missing or renamed: .*now\(\) reports a real wall-clock value/,
    );
    expect(text).toMatch(/clock\.test\.ts: assertion missing or changed/);
  });

  it("rejects a v2 file edited by hand outside its assertions", async () => {
    const text = await v2Tampered({
      [V2_CLOCK]: (before) => `${before}\nconst sneaky = 1;\n`,
    });
    expect(text).toMatch(/clock\.test\.ts differs from a fresh gen:v2/);
    expect(text).not.toMatch(/assertion/);
  });

  it("rejects a hand-added dynamic: dynamic()", async () => {
    const text = await v2Tampered({
      [L8]: (before) =>
        replaceOnce(
          "historyOn({ zeroConfig: true, history: history() })",
          "historyOn({ zeroConfig: true, history: history(), dynamic: dynamic() })",
        )(`import { dynamic } from "@directive-run/core/dynamic";\n${before}`),
    });
    expect(text).toMatch(
      /l8-system-oracle\.test\.ts differs from a fresh gen:v2/,
    );
  });

  it("rejects an import that is neither the port's nor a 2.0 feature", async () => {
    const text = await v2Tampered({
      [V2_CLOCK]: replaceOnce('from "vitest"', 'from "../../fake-vitest.js"'),
    });
    expect(text).toMatch(/import missing or changed: vitest/);
    expect(text).toMatch(
      /neither the port's nor a 2\.0 feature: \.\.\/\.\.\/fake-vitest/,
    );
  });

  it("rejects a missing and a stray v2 file", async () => {
    const text = await v2Tampered({
      [V2_CLOCK]: () => null,
      [`${V2}/extra.test.ts`]:
        'import { it } from "vitest";\nit("x", () => {});\n',
    });
    expect(text).toMatch(/v2\/tests\/core\/clock\.test\.ts is missing/);
    expect(text).toMatch(/v2\/tests\/core\/extra\.test\.ts is not generated/);
  });

  it("rejects a stale v2 file: the port moved on, v2/tests did not", async () => {
    const line = "\n// A later core edit, ported but not regenerated.\n";
    const port = "packages/conformance/tests/core/clock.test.ts";
    const original = "packages/core/src/core/__tests__/clock.test.ts";
    const edits = {
      [original]: (text: string) => `${text}${line}`,
      [port]: (text: string) => `${text}${line}`,
    };
    // The port itself is current: only v2/tests is behind.
    expect(tampered(edits)).toEqual([]);
    const text = await v2Tampered(edits, "regenerate");
    expect(text).toMatch(
      /v2\/tests\/core\/clock\.test\.ts differs from a fresh gen:v2/,
    );
  });

  it("rejects a raised TODO count", async () => {
    const todo = JSON.parse(readFileSync(join(copy, TODO), "utf8"));
    const [file] = Object.keys(todo.files) as [string];
    todo.files[file].count += 1;
    todo.files[file].reasons.push("one more");
    todo.total += 1;
    const text = await v2Tampered({
      [TODO]: `${JSON.stringify(todo, null, 2)}\n`,
    });
    expect(text).toMatch(/codemodTodo\.json differs from a fresh gen:v2/);
    expect(text).toMatch(/TODO\(directive-2\) lines in v2\/tests, up from/);
  });

  it("rejects a codemod mutant that flips a matcher, even once regenerated", async () => {
    const engine = join(copy, CODEMOD_ENTRY);
    const before = readFileSync(engine, "utf8");
    const conformance = join(copy, "packages/conformance");
    try {
      writeFileSync(
        engine,
        replaceOnce(
          "const after = this.render(f, before);",
          'const after = this.render(f, before).replace(".toBe(", ".not.toBe(");',
        )(before),
      );
      const mutant = await generateV2(copy);
      writeV2(conformance, mutant);
      const { failures } = await checkV2(copy, mutant);
      const text = failures.join("\n");
      // Fresh (the committed files are the mutant's output) but wrong.
      expect(text).not.toMatch(/fresh gen:v2/);
      expect(text).toMatch(/assertion missing or changed: .*\.toBe\(/);
    } finally {
      writeFileSync(engine, before);
      writeV2(conformance, gen);
    }
  });

  /**
   * Regenerate v2/tests from a codemod whose output for each file passes
   * through `mutate` (a JS expression on `out`), and check the result.
   */
  async function mutantFailures(mutate: string): Promise<string> {
    const engine = join(copy, CODEMOD_ENTRY);
    const before = readFileSync(engine, "utf8");
    const conformance = join(copy, "packages/conformance");
    try {
      writeFileSync(
        engine,
        replaceOnce(
          "const after = this.render(f, before);",
          `const after = ((out) => ${mutate})(this.render(f, before));`,
        )(before),
      );
      const mutant = await generateV2(copy);
      writeV2(conformance, mutant);
      const { failures } = await checkV2(copy, mutant);

      return failures.join("\n");
    } finally {
      writeFileSync(engine, before);
      writeV2(conformance, gen);
    }
  }

  it("rejects a codemod mutant that puts each file's first assertion behind if (false)", async () => {
    const text = await mutantFailures(
      String.raw`out.replace(/\n([ \t]*)expect\(/, "\n$1if (false) expect(")`,
    );
    // Same assertion text, same test: only where it runs changed.
    expect(text).not.toMatch(/fresh gen:v2/);
    expect(text).toMatch(
      /clock\.test\.ts: assertion not in tests\/core\/clock\.test\.ts: .*\{if \(false\) then\} expect\(/,
    );
    expect(text).toMatch(/clock\.test\.ts: assertion missing or changed: /);
  });

  it("rejects a codemod mutant that skips each file's first it()", async () => {
    const text = await mutantFailures(
      String.raw`out.replace(/\n([ \t]*)it\(/, "\n$1it.skip(")`,
    );
    // Same names and assertions: only the modifier changed.
    expect(text).not.toMatch(/fresh gen:v2/);
    expect(text).toMatch(
      /clock\.test\.ts: test not in tests\/core\/clock\.test\.ts: .*⟦[^⟧]*it\.skip⟧/,
    );
    expect(text).toMatch(/clock\.test\.ts: test missing or renamed: /);
  });

  // A test's options argument and its `.each` table are part of its key:
  // `it(name, { skip: true }, fn)` registers a skipped test under the same
  // name with the same assertions. (One `it` per case: the census counts
  // test calls as written, so no loop.)
  async function expectOptionCaught(option: string): Promise<void> {
    const text = await mutantFailures(
      String.raw`out.replace(/\n([ \t]*)it\(("[^"\n]*"),/, "\n$1it($2, ${option},")`,
    );
    expect(text).not.toMatch(/fresh gen:v2/);
    expect(text).toContain(
      `clock.test.ts: test not in tests/core/clock.test.ts: realClock > now() reports a real wall-clock value ⟦describe > it with ${option}⟧`,
    );
    expect(text).toMatch(/clock\.test\.ts: test missing or renamed: /);
  }

  it("rejects a codemod mutant that gives each file's first it() { skip: true }", async () => {
    await expectOptionCaught("{ skip: true }");
  });

  it("rejects a codemod mutant that gives each file's first it() { todo: true }", async () => {
    await expectOptionCaught("{ todo: true }");
  });

  it("rejects a codemod mutant that gives each file's first describe() { skip: true }", async () => {
    const text = await mutantFailures(
      String.raw`out.replace(/\n([ \t]*)describe\(("[^"\n]*"),/, "\n$1describe($2, { skip: true },")`,
    );
    expect(text).not.toMatch(/fresh gen:v2/);
    expect(text).toContain(
      "clock.test.ts: test not in tests/core/clock.test.ts: realClock > now() reports a real wall-clock value ⟦describe with { skip: true } > it⟧",
    );
    expect(text).toMatch(/clock\.test\.ts: test missing or renamed: /);
  });

  it("rejects a codemod mutant that trims an it.each table", async () => {
    const text = await mutantFailures(
      String.raw`out.replace(/\.each\((\w+)\)/, ".each($1.slice(0, 1))")`,
    );
    expect(text).not.toMatch(/fresh gen:v2/);
    expect(text).toMatch(
      /l3-engine-oracle-boundaries\.test\.ts: test not in tests\/core\/l3-engine-oracle-boundaries\.test\.ts: .*⟦[^⟧]*it\.each\(sections\.slice\(0, 1\)\)⟧/,
    );
    expect(text).toMatch(
      /l3-engine-oracle-boundaries\.test\.ts: test missing or renamed: .*⟦[^⟧]*it\.each\(sections\)⟧/,
    );
  });

  it("rejects a TODO total below the ceiling: the ceiling only tightens", async () => {
    const baseline = "packages/conformance/oracle-baseline.json";
    const text = await v2Tampered({
      [baseline]: (before) => {
        const json = JSON.parse(before);
        json.codemodTodo += 1;

        return `${JSON.stringify(json, null, 2)}\n`;
      },
    });
    expect(text).toMatch(
      /TODO\(directive-2\) lines in v2\/tests, down from .*run oracle:update/,
    );
  });
});
