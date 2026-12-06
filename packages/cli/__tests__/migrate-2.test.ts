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
import { migrateCommand } from "../src/commands/migrate.js";
import { migrate2 } from "../src/lib/migrate-2/engine.js";

/**
 * Fixture pairs live in __tests__/fixtures/migrate-2/<case>/{in,out}/.
 * `in/` is the 1.x source; `out/` holds every file the codemod changes,
 * exactly. A case with no `out/` must come through unchanged ("leave
 * alone" cases). Paths under `in/` map to absolute in-memory paths.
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
      const result = await migrate2({ root: "/", files: input });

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

  it("rejects an unknown target", async () => {
    await expect(migrateCommand(["3", dir])).rejects.toThrow("__exit__1");
  });
});
