import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatReport, migrateCommand } from "../src/commands/migrate.js";
import { migrate2 } from "../src/lib/migrate-2/engine.js";

/**
 * Fixture pairs live in __tests__/fixtures/migrate-2/<case>/{in,out}/.
 * `in/` is the 1.x source; `out/` holds every file the codemod changes,
 * exactly. A case with no `out/` must come through unchanged ("leave
 * alone" cases). Paths under `in/` map to absolute in-memory paths. An
 * optional `options.json` holds extra migrate2 options (e.g. a scope).
 */
const FIXTURES = join(__dirname, "fixtures", "migrate-2");
const CASES = readdirSync(FIXTURES).sort();

function readTree(dir: string, base = dir, out: Record<string, string> = {}) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) readTree(path, base, out);
    else out[`/${path.slice(base.length + 1)}`] = readFileSync(path, "utf8");
  }
  return out;
}

/** f01-… -> F1, f17-f20-… -> F17; r3-… (rule 3) has no single row. */
function rowOf(name: string): string | undefined {
  const m = /^f(\d+)-/.exec(name);
  return m ? `F${Number(m[1])}` : undefined;
}

describe("directive migrate 2 — fixtures", () => {
  for (const name of CASES) {
    it(name, { timeout: 60_000 }, async () => {
      const input = readTree(join(FIXTURES, name, "in"));
      const expected = readTree(join(FIXTURES, name, "out"));
      const optionsFile = join(FIXTURES, name, "options.json");
      const extra = existsSync(optionsFile)
        ? JSON.parse(readFileSync(optionsFile, "utf8"))
        : {};
      const result = await migrate2({ root: "/", files: input, ...extra });

      const actual = Object.fromEntries(
        result.changed.map((f) => [f.path, f.after]),
      );
      expect(actual).toEqual(expected);

      const row = rowOf(name);
      if (row && Object.keys(expected).length > 0) {
        expect(result.hits.map((h) => h.row)).toContain(row);
      }
      if (name.includes("todo")) {
        expect(result.hits.some((h) => h.todo)).toBe(true);
        expect(Object.values(actual).join("\n")).toContain(
          "// TODO(directive-2): ",
        );
      }

      // Idempotent: a second run over the output changes nothing.
      const second = await migrate2({
        root: "/",
        files: { ...input, ...actual },
        ...extra,
      });
      expect(second.changed.map((f) => f.path)).toEqual([]);
    });
  }

  it("has a positive and a leave-alone case for every rule group", () => {
    const groups = [
      "f01",
      "f02",
      "f03",
      "f04",
      "f05",
      "f09",
      "f11",
      "f12",
      "f13",
      "f14",
      "f17",
      "f21",
    ];
    for (const g of groups) {
      const cases = CASES.filter((c) => c.startsWith(`${g}-`));
      const positive = cases.filter((c) =>
        existsSync(join(FIXTURES, c, "out")),
      );
      const leaveAlone = cases.filter((c) => c.endsWith("-leave-alone"));
      expect({ g, positive: positive.length > 0 }).toEqual({
        g,
        positive: true,
      });
      expect({ g, leaveAlone: leaveAlone.length }).toEqual({
        g,
        leaveAlone: 1,
      });
      expect(existsSync(join(FIXTURES, `${g}-leave-alone`, "out"))).toBe(false);
    }
  });
});

describe("directive migrate 2 — file handling", () => {
  it("keeps CRLF line endings in every inserted line", async () => {
    const text = [
      'import { createSystem } from "@directive-run/core";',
      'import { counter } from "./counter";',
      "const isDev = true;",
      "export const system = createSystem({",
      "  module: counter,",
      "  trace: isDev,",
      "});",
      "system.inspect();",
      "",
    ].join("\r\n");
    const result = await migrate2({
      root: "/",
      files: { "/src/main.ts": text },
    });
    const after = result.changed[0]!.after;
    expect(after).toContain("// TODO(directive-2): ");
    expect(after).toContain("inspect: inspect(),");
    expect(after.replace(/\r\n/g, "")).not.toContain("\n");
    const second = await migrate2({
      root: "/",
      files: { "/src/main.ts": after },
    });
    expect(second.changed).toEqual([]);
  }, 60_000);

  it("lists .vue and .svelte files as skipped instead of ignoring them", async () => {
    const result = await migrate2({
      root: "/",
      files: {
        "/src/App.vue":
          "<script setup>useDirective(m, { history: true })</script>",
        "/src/Counter.svelte":
          "<script>const s = createSystem({ history: true });</script>",
        "/src/main.ts": "export const x = 1;\n",
      },
    });
    expect(result.skipped).toEqual(["src/App.vue", "src/Counter.svelte"]);
    expect(result.filesScanned).toBe(1);
    const report = formatReport(result, "/", "dry-run");
    expect(report).toContain("skipped 2 .vue/.svelte files");
    expect(report).toContain("  src/App.vue");
  }, 60_000);
});

describe("directive migrate 2 — command", () => {
  let dir: string;

  beforeEach(() => {
    dir = join(
      tmpdir(),
      `directive-cli-migrate2-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "src", "main.ts"),
      'import { createSystem } from "@directive-run/core";\nimport { counter } from "./counter";\n\nexport const system = createSystem({ module: counter, history: true });\n',
    );
    vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`__exit__${code}`);
    }) as never);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const main = () => readFileSync(join(dir, "src", "main.ts"), "utf8");

  it("--check exits 1 when changes are needed and writes nothing", async () => {
    const before = main();
    await expect(
      migrateCommand(["2", dir, "--root", dir, "--check"]),
    ).rejects.toThrow("__exit__1");
    expect(main()).toBe(before);
  }, 60_000);

  it("--dry-run prints a diff summary and writes nothing", async () => {
    const before = main();
    await migrateCommand(["2", dir, "--root", dir, "--dry-run"]);
    expect(main()).toBe(before);
    const printed = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(printed).toContain("src/main.ts");
    expect(printed).toContain("+2");
    expect(printed).toContain("F1");
    expect(printed).toContain("dry run, nothing written");
  }, 60_000);

  it("writes in place, then --check passes and a rerun is a no-op", async () => {
    await migrateCommand(["2", dir, "--root", dir]);
    const once = main();
    expect(once).toContain(
      'import { history } from "@directive-run/core/history";',
    );
    expect(once).toContain("history: history()");

    await migrateCommand(["2", dir, "--root", dir, "--check"]);
    await migrateCommand(["2", dir, "--root", dir]);
    expect(main()).toBe(once);
  }, 60_000);

  it("--scope file adds an untraced use's feature only to that file's systems", async () => {
    writeFileSync(
      join(dir, "src", "debug.ts"),
      'import { createSystem } from "@directive-run/core";\nimport { counter } from "./counter";\n\nexport function dump(system: any) {\n  return system.inspect();\n}\n\nexport const local = createSystem({ module: counter });\n',
    );
    await migrateCommand(["2", dir, "--root", dir, "--scope", "file"]);
    expect(main()).not.toContain("inspect");
    const debug = readFileSync(join(dir, "src", "debug.ts"), "utf8");
    expect(debug).toContain(
      "createSystem({ module: counter, inspect: inspect() })",
    );

    await migrateCommand(["2", dir, "--root", dir, "--scope=file", "--check"]);
  }, 60_000);

  it("rejects an unknown --scope", async () => {
    const before = main();
    await expect(
      migrateCommand(["2", dir, "--root", dir, "--scope", "repo"]),
    ).rejects.toThrow("__exit__1");
    expect(main()).toBe(before);
  });

  it("rejects an unknown target", async () => {
    await expect(migrateCommand(["3", dir])).rejects.toThrow("__exit__1");
  });
});

describe("directive migrate 2 — F9 through a cast container", () => {
  // `(system.derive as any).register("answer", { compute: 42 })` once got
  // predicates() but not dynamic(), so the migrated call threw
  // featureMissing("dynamic"). Every cast must migrate exactly as the
  // uncast call does: the same output, the cast text aside.
  const WRAPS: [string, (c: string) => string][] = [
    ["as any", (c) => `(${c} as any)`],
    ["as unknown as X", (c) => `(${c} as unknown as Record<string, any>)`],
    ["satisfies", (c) => `(${c} satisfies object)`],
    ["parenthesised", (c) => `(${c})`],
    ["non-null", (c) => `${c}!`],
    ["angle-bracket", (c) => `(<any>${c})`],
    ["angle-bracket unknown", (c) => `(<Record<string, any>>(<unknown>${c}))`],
  ];
  // The cast wraps the container (`(<any>sys.derive).register`) or the
  // system itself (`(<any>sys).derive.register`).
  const TARGETS = ["container", "system"] as const;
  const CONTAINERS = ["derive", "constraints", "resolvers", "effects"];
  const METHODS = ["register", "assign", "unregister", "call"];

  function file(call: string, traced: boolean): string {
    const use = traced
      ? `${call.replaceAll("$S", "system")};`
      : `export function poke(sys: any) {\n  ${call.replaceAll("$S", "sys")};\n}`;
    return `import { createModule, createSystem, t } from "@directive-run/core";

const m = createModule("m", {
  schema: { facts: { n: t.number() }, derivations: {} },
  init: (f) => {
    f.n = 1;
  },
});

export const system = createSystem({ module: m });
${use}
`;
  }

  for (const traced of [true, false]) {
    it(
      `${traced ? "a traced" : "an untraced"} system: every cast form, container and method`,
      {
        timeout: 120_000,
      },
      async () => {
        const cases: Array<{ path: string; cast: string; plain: string }> = [];
        for (const [label, wrap] of WRAPS)
          for (const target of TARGETS)
            for (const container of CONTAINERS)
              for (const method of METHODS) {
                const args =
                  method === "register" || method === "assign"
                    ? `("k", { compute: () => 1 })`
                    : `("k")`;
                cases.push({
                  path: `/src/${label.replaceAll(" ", "-")}-${target}-${container}-${method}.ts`,
                  cast:
                    target === "container"
                      ? `${wrap(`$S.${container}`)}.${method}${args}`
                      : `${wrap("$S")}.${container}.${method}${args}`,
                  plain: `$S.${container}.${method}${args}`,
                });
              }
        // File scope: an untraced use adds its feature to its own file only.
        const run = async (pick: "cast" | "plain") => {
          const files = Object.fromEntries(
            cases.map((c) => [c.path, file(c[pick], traced)]),
          );
          const result = await migrate2({ root: "/", files, scope: "file" });
          const after = Object.fromEntries(
            result.changed.map((f) => [f.path, f.after]),
          );
          return (path: string) => after[path] ?? files[path]!;
        };
        const cast = await run("cast");
        const plain = await run("plain");
        const sys = traced ? "system" : "sys";
        for (const c of cases) {
          const expected = plain(c.path);
          // The uncast form adds dynamic() (with a TODO when untraced).
          expect(expected).toContain("dynamic: dynamic()");
          if (!traced) {
            expect(expected).toMatch(/TODO\(directive-2\): .*dynamic\(\)/);
          }
          expect(cast(c.path), c.path).toBe(
            expected.replace(
              c.plain.replaceAll("$S", sys),
              c.cast.replaceAll("$S", sys),
            ),
          );
        }
      },
    );
  }
});
