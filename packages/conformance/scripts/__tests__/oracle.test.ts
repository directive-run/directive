/**
 * The census, the harness lock and the oracle guard catch what they claim.
 *
 * Census cases feed synthetic vitest reports (built from layers.json, so the
 * clean report is exactly what a full run produces) and tamper with them.
 * Lock and guard cases tamper with a copy of the harness.
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Project } from "ts-morph";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  ALL_PROJECTS,
  CHECKS_PROJECT,
  DIFF_PROJECT,
  DIFF_TEST_ROOTS,
  FUZZ_FLOOR,
  FUZZ_V2_FLOOR,
  type JsonReport,
  census,
  checkAheadOfV1,
  checkConfig,
  checkDivergences,
  checkFuzzRuns,
  checkHooksFired,
  checkScenarioLayers,
  diffTestFiles,
  goldenTagProblem,
  pluginHooks,
  prodPorts,
  unbuiltReached,
  unbuiltSpecifiers,
  v2Skips,
} from "../../lib/census.js";
import {
  type CoreEntry,
  coreEntries,
  v2Entries,
  v2FeatureEntries,
} from "../../lib/core-entries.js";
import { FUZZ_DEFAULT_RUNS, maxRunaways, v2Cases } from "../../lib/fuzz.js";
import {
  checkBaseline,
  checkPullRequest,
  readStackedSteps,
} from "../../lib/guard.js";
import { checkLock } from "../../lib/harness.js";
import { staticTests } from "../../lib/tests.js";
import { checkV1Pin } from "../../lib/v1-pin.js";

// Each case does seconds of synchronous work (a full re-classification).
// Yield a macrotask after each, so vitest's worker RPC is answered between
// cases instead of timing out behind a run of them.
afterEach(() => new Promise<void>((resolve) => setImmediate(resolve)));

const conformance = join(dirname(fileURLToPath(import.meta.url)), "../..");
const repoRoot = join(conformance, "../..");
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);

    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** The reports a complete, green run produces. */
function cleanReports(): Record<string, JsonReport> {
  const layersFile = readJson(join(conformance, "layers.json"));
  const layers = layersFile.files as Record<
    string,
    { tests: Record<string, unknown> }
  >;
  const current = readJson(join(conformance, "layers.rules.json")).current;
  const prod = new Set(prodPorts(conformance));
  const ports = Object.keys(layers).filter((f) => f.endsWith(".test.ts"));
  const file = (
    rel: string,
    names: string[],
    status: (name: string) => string = () => "passed",
  ) => ({
    name: join(conformance, rel),
    assertionResults: names.map((n) => {
      const parts = n.split(" > ");

      return {
        ancestorTitles: parts.slice(0, -1),
        title: parts[parts.length - 1] as string,
        status: status(n),
      };
    }),
  });
  // On v2 the layer gate skips what core-next has not built yet, and the
  // project runs the port's codemod output, v2/tests/x.
  const portFile = (rel: string, project: string) =>
    file(
      project.startsWith("conformance:v2") ? `v2/${rel}` : rel,
      Object.keys(layers[rel]?.tests ?? {}).map((k) => k.replace(/ #\d+$/, "")),
      (n) =>
        project.startsWith("conformance:v2") &&
        v2Skips(layersFile, current, rel, n)
          ? "skipped"
          : "passed",
    );
  const self = (engine: string) =>
    file(
      "self/engine-identity.test.ts",
      Array.from(
        {
          length:
            coreEntries().length +
            // On v2, one per feature entry and the no-default-features check.
            (engine.startsWith("conformance:v2")
              ? v2FeatureEntries().length + 1
              : 0) +
            (engine.startsWith("conformance:v1") ? 6 : 5),
        },
        (_, i) => `engine identity (${engine}) > case ${i}`,
      ),
    );
  const out: Record<string, JsonReport> = {};
  for (const name of ALL_PROJECTS) {
    if (name === CHECKS_PROJECT || name === DIFF_PROJECT) {
      continue;
    }
    const isProd = name.endsWith(":prod");
    out[name] = {
      testResults: [
        ...ports
          .filter((f) => prod.has(f) === isProd)
          .map((f) => portFile(f, name)),
        self(name),
      ],
    };
  }
  const declared = new Project({ useInMemoryFileSystem: true });
  out[DIFF_PROJECT] = {
    testResults: diffTestFiles(conformance).map((rel) =>
      file(
        rel,
        staticTests(
          declared.createSourceFile(
            `/${rel}`,
            readFileSync(join(conformance, rel), "utf8"),
          ),
          DIFF_TEST_ROOTS,
        ).map((t) => t.key),
      ),
    ),
  };
  out[CHECKS_PROJECT] = {
    testResults: [
      ...walk(join(conformance, "scripts/__tests__")),
      ...walk(join(conformance, "contracts")),
    ]
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => relative(conformance, f))
      .map((rel) => {
        const text = readFileSync(join(conformance, rel), "utf8");
        const count = (text.match(/^\s*it\(/gm) ?? []).length;

        return file(
          rel,
          Array.from({ length: count }, (_, i) => `case ${i}`),
        );
      }),
  };

  return out;
}

describe("the census", () => {
  it("passes a complete run", () => {
    expect(census(repoRoot, cleanReports())).toEqual([]);
  });

  it("fails when a directory of ports did not run", () => {
    const reports = cleanReports();
    const local = reports["conformance:local"] as JsonReport;
    local.testResults = local.testResults.filter(
      (f) => !f.name.includes("/tests/plugins/"),
    );
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /conformance:local: tests\/plugins\/logging\.test\.ts did not run/,
    );
  });

  it("fails a v2 project that runs a port instead of its codemod output", () => {
    const reports = cleanReports();
    const v2 = reports["conformance:v2"] as JsonReport;
    const at = v2.testResults.findIndex((f) =>
      f.name.endsWith("/v2/tests/core/blackbox-facts.test.ts"),
    );
    const ran = v2.testResults[at] as JsonReport["testResults"][number];
    v2.testResults[at] = {
      ...ran,
      name: join(conformance, "tests/core/blackbox-facts.test.ts"),
    };
    const failures = census(repoRoot, reports).join("\n");
    expect(failures).toMatch(
      /conformance:v2: tests\/core\/blackbox-facts\.test\.ts ran, but the v2 projects run its codemod output/,
    );
    expect(failures).toMatch(
      /conformance:v2: tests\/core\/blackbox-facts\.test\.ts did not run/,
    );
  });

  it("fails when a v2 file is missing or a v2 test is renamed", () => {
    const reports = cleanReports();
    const dist = reports["conformance:v2:dist"] as JsonReport;
    dist.testResults = dist.testResults.filter(
      (f) => !f.name.endsWith("/v2/tests/core/blackbox-facts.test.ts"),
    );
    const v2 = reports["conformance:v2"] as JsonReport;
    const renamed = v2.testResults
      .find((f) => f.name.endsWith("/v2/tests/core/blackbox-facts.test.ts"))
      ?.assertionResults.find((a) => a.status === "passed") as {
      ancestorTitles: string[];
      title: string;
    };
    const was = [...renamed.ancestorTitles, renamed.title].join(" > ");
    renamed.title = `${renamed.title} (renamed)`;
    const failures = census(repoRoot, reports).join("\n");
    expect(failures).toMatch(
      /conformance:v2:dist: tests\/core\/blackbox-facts\.test\.ts did not run/,
    );
    expect(failures).toContain(`"${was}" did not run`);
  });

  it("fails when v2 skips a test at or below its layer", () => {
    const reports = cleanReports();
    const ran = reports["conformance:v2"]?.testResults
      .flatMap((f) => f.assertionResults)
      .find((a) => a.status === "passed" && !a.title.startsWith("case ")) as {
      status: string;
    };
    ran.status = "skipped";
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /skipped but at or below the v2 layer/,
    );
  });

  it("fails when v2 runs a test above its layer", () => {
    const reports = cleanReports();
    const gated = reports["conformance:v2"]?.testResults
      .flatMap((f) => f.assertionResults)
      .find((a) => a.status === "skipped") as { status: string };
    gated.status = "passed";
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /is above the v2 layer but passed/,
    );
  });

  describe("layer-tagged golden checks", () => {
    // current is L12 in this repo: no golden part is gated (the signed and
    // ledger parts are L12, history L8, persistence L6). A part above
    // current is shown through goldenTagProblem with an earlier current.
    const LEDGER = "[L12] v2: the ledger golden round-trips with 1.35.0";
    const HISTORY = "[L8] v2: the history golden round-trips with 1.35.0";
    const PERSISTENCE =
      "[L6] the persistence golden: core-next saves 1.35.0's flat format";
    const checks = (reports: Record<string, JsonReport>) =>
      reports[CHECKS_PROJECT]?.testResults as {
        name: string;
        assertionResults: { title: string; status: string }[];
      }[];
    const inGolden = (
      add: [title: string, status: string][],
      file = "contracts/golden.test.ts",
    ) => {
      const reports = cleanReports();
      const target = checks(reports).find((f) => f.name.endsWith(file));
      if (!target) {
        throw new Error(`no ${file} in the checks report`);
      }
      // Retitle the file's first cases, so its count of tests stays right.
      add.forEach(([title, status], i) => {
        const base = target.assertionResults[i] as { title: string };
        target.assertionResults[i] = { ...base, title, status };
      });

      return census(repoRoot, reports).join("\n");
    };

    it("passes a part skipped above current and a script check that ran", () => {
      expect(
        inGolden([
          [LEDGER, "passed"],
          [HISTORY, "passed"],
          ["[L0] the script's writes land", "passed"],
        ]),
      ).toBe("");
      expect(goldenTagProblem(LEDGER, "skipped", "L11")).toBeNull();
    });

    it("fails when a tagged check is skipped at or below current, or runs above it", () => {
      const out = inGolden([
        ["[L0] the script's writes land", "skipped"],
        [LEDGER, "skipped"],
        [HISTORY, "skipped"],
      ]);
      expect(out).toMatch(
        /"\[L0\] the script's writes land" is skipped but at or below the v2 layer/,
      );
      expect(out).toMatch(
        /"\[L8\] v2: the history golden .*" is skipped but at or below the v2 layer/,
      );
      expect(out).toMatch(
        /"\[L12\] v2: the ledger golden .*" is skipped but at or below the v2 layer/,
      );
      expect(goldenTagProblem(LEDGER, "passed", "L11")).toMatch(
        /is above the v2 layer but passed/,
      );
    });

    it("fails a skipped title tagged with a layer that does not exist", () => {
      for (const tag of ["L14", "L99"]) {
        expect(
          inGolden([[`[${tag}] v2: the ledger golden round-trips`, "skipped"]]),
        ).toMatch(new RegExp(`is tagged \\[${tag}\\], which is not a layer`));
      }
    });

    it("fails a title whose tag is not the layer its part needs", () => {
      expect(
        inGolden([["[L5] v2: the signed golden round-trips", "skipped"]]),
      ).toMatch(/is tagged \[L5\] but the signed golden needs L12/);
      // A later layer than its part's features skips forever.
      expect(
        inGolden([["[L13] the persistence golden round-trips", "skipped"]]),
      ).toMatch(/is tagged \[L13\] but the persistence golden needs L6/);
      expect(inGolden([["[L13] an unbuilt part", "skipped"]])).toMatch(
        /is tagged \[L13\] but a title naming no golden part needs L0/,
      );
    });

    it("fails a skipped [Ln] title in any checks file but golden.test.ts", () => {
      for (const title of [LEDGER, PERSISTENCE, "[L13] an unbuilt part"]) {
        expect(
          inGolden([[title, "skipped"]], "scripts/__tests__/oracle.test.ts"),
        ).toMatch(/oracle\.test\.ts > ".*" was skipped/);
      }
    });

    it("skips exactly while the tag is above current: Ln equal to current passes", () => {
      expect(goldenTagProblem(PERSISTENCE, "passed", "L6")).toBeNull();
      expect(goldenTagProblem(PERSISTENCE, "skipped", "L6")).toMatch(
        /skipped but at or below the v2 layer/,
      );
      expect(goldenTagProblem(PERSISTENCE, "skipped", "L5")).toBeNull();
      expect(goldenTagProblem(PERSISTENCE, "passed", "L5")).toMatch(
        /above the v2 layer but passed/,
      );
      // Nothing built yet: every tag is above current.
      expect(goldenTagProblem(PERSISTENCE, "skipped", null)).toBeNull();
      expect(goldenTagProblem(PERSISTENCE, "passed", null)).toMatch(
        /above the v2 layer but passed/,
      );
    });
  });

  it("fails when a test was skipped outside aheadOfV1", () => {
    const reports = cleanReports();
    const first = reports["conformance:local"]?.testResults[0]
      ?.assertionResults[0] as { status: string };
    first.status = "skipped";
    expect(census(repoRoot, reports).join("\n")).toMatch(/was skipped/);
  });

  it("fails on a todo", () => {
    const reports = cleanReports();
    const first = reports["conformance:v1"]?.testResults[0]
      ?.assertionResults[0] as { status: string };
    first.status = "todo";
    expect(census(repoRoot, reports).join("\n")).toMatch(/is todo/);
  });

  it("fails when the self test did not run", () => {
    const reports = cleanReports();
    const v1 = reports["conformance:v1"] as JsonReport;
    v1.testResults = v1.testResults.filter((f) => !f.name.includes("/self/"));
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /conformance:v1: self\/engine-identity\.test\.ts did not run/,
    );
  });

  it("names the unbuilt entries a source imports, however it quotes them", () => {
    const entries = [
      { specifier: "@directive-run/core", file: "/n/index.ts" },
      { specifier: "@directive-run/core/testing", file: "/n/unbuilt.ts" },
      { specifier: "@directive-run/core/worker", file: "/n/unbuilt.ts" },
    ];
    const src = `import { a } from "@directive-run/core";
      vi.mock('@directive-run/core/testing', () => ({}));`;
    expect(unbuiltSpecifiers(src, entries)).toEqual([
      "@directive-run/core/testing",
    ]);
    expect(
      unbuiltSpecifiers("import x from '@directive-run/core'", entries),
    ).toEqual([]);
  });

  // A port's tests that reach a binding of an entry core-next has not built.
  const reachingUnbuilt = (rel: string, entries: CoreEntry[]) =>
    unbuiltReached(
      new Project({ useInMemoryFileSystem: true }).createSourceFile(
        `/${rel}`,
        readFileSync(join(conformance, rel), "utf8"),
      ),
      entries,
    );

  it("fails when a v2 test ran that reaches an unbuilt entry", () => {
    // Synthetic, so the rule is exercised even when core-next has built every
    // entry: map one real entry to an unbuilt stub and take a v2 test that
    // reaches it.
    const real = v2Entries(repoRoot);
    let found:
      | {
          entries: CoreEntry[];
          reports: Record<string, JsonReport>;
          test: { status: string };
        }
      | undefined;
    for (const entry of real) {
      const entries = real.map((e) =>
        e === entry ? { ...e, file: "/n/unbuilt.ts" } : e,
      );
      const reports = cleanReports();
      for (const f of reports["conformance:v2"]?.testResults ?? []) {
        const reached = reachingUnbuilt(relative(conformance, f.name), entries);
        const test = f.assertionResults.find((a) =>
          reached.has([...a.ancestorTitles, a.title].join(" > ")),
        );
        if (test) {
          found = { entries, reports, test };
          break;
        }
      }
      if (found) {
        break;
      }
    }
    expect(found, "a test that reaches an unbuilt entry").toBeDefined();
    const { entries, reports, test } = found as NonNullable<typeof found>;
    test.status = "passed";
    expect(
      census(repoRoot, reports, { v2: entries, v2Dist: entries }).join("\n"),
    ).toMatch(
      /ran \(passed\) but the file imports .* which core-next has not built/,
    );
  });

  it("flags an unbuilt-entry read in the options-object form it(name, { timeout }, fn)", () => {
    // One line, so the census fixture's `^it(` count ignores this source.
    // Synthetic entries, so the check does not depend on which entries
    // core-next has built yet (`/plugins` was this test's example until L6b
    // built it).
    const entries = [
      { specifier: "@directive-run/core/not-built-yet", file: "/x/unbuilt.ts" },
      { specifier: "@directive-run/core", file: "/x/index.ts" },
    ];
    const src =
      'import { helper } from "@directive-run/core/not-built-yet"; import { it } from "vitest"; ' +
      'it("plain", () => {}); it("with options", { timeout: 5000 }, () => { helper(); });';
    const reached = unbuiltReached(
      new Project({ useInMemoryFileSystem: true }).createSourceFile(
        "/options-form.test.ts",
        src,
      ),
      entries,
    );
    expect([...reached.keys()]).toEqual(["with options"]);
  });

  it("accepts a v2 test in a file importing an unbuilt entry it never reaches", () => {
    // Synthetic, so the check does not depend on which entries core-next has
    // built yet: one unbuilt entry, one test that calls into it, one that
    // never does.
    const entries = [
      { specifier: "@directive-run/core/not-built-yet", file: "/x/unbuilt.ts" },
      { specifier: "@directive-run/core", file: "/x/index.ts" },
    ];
    const src = [
      'import { describe, it } from "vitest";',
      'import { createSystem } from "@directive-run/core";',
      'import { helper } from "@directive-run/core/not-built-yet";',
      'describe("d", () => {',
      '  it("reaches it", () => { helper(); });',
      '  it("never reaches it", () => { createSystem({}); });',
      "});",
    ].join("\n");
    expect(unbuiltSpecifiers(src, entries)).toEqual([
      "@directive-run/core/not-built-yet",
    ]);
    const reached = unbuiltReached(
      new Project({ useInMemoryFileSystem: true }).createSourceFile(
        "/tests/core/synthetic.test.ts",
        src,
      ),
      entries,
    );
    expect(reached.has("d > never reaches it")).toBe(false);
    expect(reached.get("d > reaches it")).toEqual([
      "@directive-run/core/not-built-yet",
    ]);
  });

  it("fails when a project produced no report", () => {
    const reports = cleanReports();
    delete reports[CHECKS_PROJECT];
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /conformance:checks produced no report/,
    );
  });

  it("fails when v1 and local ran different tests in a file", () => {
    const reports = cleanReports();
    const file = reports["conformance:v1"]?.testResults.find((f) =>
      f.name.endsWith("tests/core/clock.test.ts"),
    ) as JsonReport["testResults"][number];
    file.assertionResults.pop();
    const text = census(repoRoot, reports).join("\n");
    expect(text).toMatch(
      /clock\.test\.ts: conformance:v1 and conformance:local ran different tests/,
    );
    expect(text).toMatch(/clock\.test\.ts ran \d+ tests, layers\.json names/);
  });

  it("fails when the tamper tests ran fewer cases than they declare", () => {
    const reports = cleanReports();
    reports[CHECKS_PROJECT]?.testResults[0]?.assertionResults.pop();
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /conformance:checks: .* ran \d+ tests, expected/,
    );
  });
});

describe("the differential project", () => {
  const diffFile = (reports: Record<string, JsonReport>, suffix: string) =>
    reports[DIFF_PROJECT]?.testResults.find((f) =>
      f.name.endsWith(suffix),
    ) as JsonReport["testResults"][number];

  it("fails when a scenario file did not run", () => {
    const reports = cleanReports();
    const diff = reports[DIFF_PROJECT] as JsonReport;
    diff.testResults = diff.testResults.filter(
      (f) => !f.name.endsWith("l2-constraints-resolvers.test.ts"),
    );
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /conformance:diff: diff\/scenarios\/l2-constraints-resolvers\.test\.ts did not run/,
    );
  });

  it("fails when a scenario was skipped", () => {
    const reports = cleanReports();
    const first = diffFile(reports, "l0-facts-derivations.test.ts")
      .assertionResults[0] as { status: string };
    first.status = "skipped";
    expect(census(repoRoot, reports).join("\n")).toMatch(
      /conformance:diff: .*l0-facts-derivations\.test\.ts > .* was skipped/,
    );
  });

  it("fails when a scenario is missing or renamed", () => {
    const reports = cleanReports();
    const results = diffFile(reports, "l2-constraints-resolvers.test.ts")
      .assertionResults as Array<{ title: string }>;
    (results[0] as { title: string }).title = "renamed";
    results.pop();
    const text = census(repoRoot, reports).join("\n");
    expect(text).toMatch(/l2-constraints-resolvers\.test\.ts > .* did not run/);
    expect(text).toMatch(/ran \d+ tests, declares \d+/);
  });

  it("fails when the fuzzer or the harness self tests did not run", () => {
    const reports = cleanReports();
    const diff = reports[DIFF_PROJECT] as JsonReport;
    diff.testResults = diff.testResults.filter(
      (f) => !f.name.includes("/diff/fuzz/") && !f.name.includes("/diff/self/"),
    );
    const text = census(repoRoot, reports).join("\n");
    expect(text).toMatch(/diff\/fuzz\/fuzz\.test\.ts did not run/);
    expect(text).toMatch(/diff\/self\/tamper\.test\.ts did not run/);
  });

  describe("in a copy", () => {
    let copy: string;
    beforeAll(() => {
      copy = mkdtempSync(join(tmpdir(), "conformance-diff-"));
      for (const f of ["diff", "layers.rules.json"]) {
        cpSync(join(conformance, f), join(copy, f), { recursive: true });
      }
    });
    afterAll(() => rmSync(copy, { recursive: true, force: true }));
    const withFile = (rel: string, text: string, run: () => string[]) => {
      const path = join(copy, rel);
      const before = readFileSync(path, "utf8");
      writeFileSync(path, text);
      try {
        return run().join("\n");
      } finally {
        writeFileSync(path, before);
      }
    };
    const divergences = (entries: unknown, used: string[] | null) =>
      withFile("diff/divergences.json", JSON.stringify(entries), () =>
        checkDivergences(copy, used ? new Set(used) : null),
      );
    const entry = {
      id: "d1",
      scenario: "a constraint requires, a resolver satisfies",
      stream: "observe",
      kind: "requirement.created",
      step: 1,
      op: "missing",
      reason: "v2 emits the event one step later, by design",
      approvedBy: "Jason",
      date: "2026-10-14",
    };
    const rules = () =>
      JSON.parse(readFileSync(join(copy, "layers.rules.json"), "utf8"));

    it("accepts the committed scenario layers, divergences and hook list", () => {
      expect(checkScenarioLayers(copy)).toEqual([]);
      expect(checkDivergences(copy, null)).toEqual([]);
      expect(
        checkHooksFired(
          copy,
          new Set(pluginHooks(copy).filter((h) => h !== "onFactDelete")),
        ),
      ).toEqual([]);
    });

    it("rejects a scenario without a layer, a layer for no scenario, a bad layer", () => {
      const edited = rules();
      const titles = Object.keys(edited.scenarios);
      const dropped = titles[0] as string;
      const bad = titles[1] as string;
      edited.scenarios = Object.fromEntries(
        Object.entries(edited.scenarios).filter(([t]) => t !== dropped),
      );
      edited.scenarios[bad] = "L99";
      edited.scenarios["a scenario that is gone"] = "L2";
      const text = withFile("layers.rules.json", JSON.stringify(edited), () =>
        checkScenarioLayers(copy),
      );
      expect(text).toContain(`scenario "${dropped}"`);
      expect(text).toContain(`scenario "${bad}"`);
      expect(text).toMatch(/names "a scenario that is gone"/);
    });

    it("rejects a duplicated or computed scenario title", () => {
      const file = "diff/scenarios/l0-facts-derivations.test.ts";
      const text = readFileSync(join(copy, file), "utf8");
      const first = text.match(/scenario\(\s*("[^"]+")/)?.[1] as string;
      const duplicated = `${text}\nscenario(${first}, () => ({}), []);\nscenario(\`computed \${1}\`, () => ({}), []);\n`;
      const out = withFile(file, duplicated, () => checkScenarioLayers(copy));
      expect(out).toMatch(/is used twice/);
      expect(out).toMatch(/needs a literal title/);
    });

    it("accepts a complete, used divergence", () => {
      expect(divergences([entry], ["d1"])).toBe("");
      const { step: _s, op: _o, ...broad } = entry;
      expect(divergences([broad], ["d1"])).toBe("");
    });

    it("rejects a stale divergence", () => {
      expect(divergences([entry], [])).toMatch(/d1 covers no difference/);
    });

    it("rejects a divergence nobody signed off", () => {
      expect(divergences([{ ...entry, approvedBy: " " }], ["d1"])).toMatch(
        /d1 needs approvedBy/,
      );
      const { approvedBy: _, ...unsigned } = entry;
      expect(divergences([unsigned], ["d1"])).toMatch(/d1 must have/);
    });

    it("rejects a malformed divergence (index-keyed paths included)", () => {
      const text = divergences(
        [
          {
            ...entry,
            stream: "trace[3]",
            kind: "",
            step: 1.5,
            op: "shifted",
            reason: "x",
            date: "today",
          },
          { ...entry, extra: true },
          entry,
        ],
        ["d1"],
      );
      expect(text).toMatch(/stream must be one of/);
      expect(text).toMatch(/needs the kind/);
      expect(text).toMatch(/step must be an integer/);
      expect(text).toMatch(/op must be missing, extra, changed or moved/);
      expect(text).toMatch(/needs a reason/);
      expect(text).toMatch(/YYYY-MM-DD/);
      expect(text).toMatch(/d1 must have/);
      expect(text).toMatch(/duplicate id d1/);
      expect(divergences({ not: "an array" }, null)).toMatch(
        /must be an array/,
      );
    });

    it("requires every hook to fire or be listed with a reason", () => {
      const hooks = pluginHooks(copy);
      expect(hooks).toHaveLength(46);
      const fired = new Set(hooks.filter((h) => h !== "onFactDelete"));
      const notFired = new Set([...fired].filter((h) => h !== "onSnapshot"));
      expect(checkHooksFired(copy, notFired).join("\n")).toMatch(
        /onSnapshot never fired/,
      );
      // Listed but fired: stale.
      expect(checkHooksFired(copy, new Set(hooks)).join("\n")).toMatch(
        /lists onFactDelete, which fired/,
      );
      const listed = withFile(
        "diff/unfired-hooks.json",
        JSON.stringify({
          onFactDelete: { reason: "short", layer: "L0" },
          onNotAHook: { reason: "a long enough reason", layer: "L0" },
        }),
        () => checkHooksFired(copy, fired),
      );
      expect(listed).toMatch(/onFactDelete needs a reason and a layer/);
      expect(listed).toMatch(/names onNotAHook, which is not a hook/);
    });
  });

  it("requires the fuzzer to run at least its floor", () => {
    expect(checkFuzzRuns([{ seed: 1, runs: FUZZ_FLOOR }], false)).toEqual([]);
    expect(checkFuzzRuns([], false)).toEqual([
      "conformance:diff: the fuzzer reported no runs",
    ]);
    expect(checkFuzzRuns([{ seed: 1, runs: 0 }], false).join("\n")).toMatch(
      /compared 0 cases .* floor is 200/,
    );
    expect(checkFuzzRuns([{ seed: 1, runs: Number.NaN }], false)).toHaveLength(
      1,
    );
  });

  it("caps runaway fuzz cases at max(1% of cases, 2)", () => {
    // 205 generated: 2 runaways are fine, 3 are not.
    expect(checkFuzzRuns([{ seed: 1, runs: 203, runaway: 2 }], false)).toEqual(
      [],
    );
    expect(
      checkFuzzRuns([{ seed: 1, runs: 202, runaway: 3 }], false).join("\n"),
    ).toMatch(/3 runaway fuzz cases .* at most 2 allowed/);
    // 1% scales: 1000 generated allows 10.
    expect(checkFuzzRuns([{ seed: 1, runs: 990, runaway: 10 }], false)).toEqual(
      [],
    );
    expect(
      checkFuzzRuns([{ seed: 1, runs: 989, runaway: 11 }], false),
    ).toHaveLength(1);
    expect(maxRunaways(205)).toBe(2);
  });

  it("requires the fuzzer to compare a floor of cases on v2 while v2 runs anything", () => {
    const run = (v2?: number) => ({
      seed: 1,
      runs: FUZZ_DEFAULT_RUNS,
      runaway: 0,
      ...(v2 === undefined ? {} : { v2 }),
    });

    expect(checkFuzzRuns([run(FUZZ_V2_FLOOR)], true)).toEqual([]);
    expect(checkFuzzRuns([run(v2Cases(FUZZ_DEFAULT_RUNS))], true)).toEqual([]);
    // The fuzz run the gap left: v2 in none of the cases.
    expect(checkFuzzRuns([run(0)], true).join("\n")).toMatch(
      /compared 0 cases on v2 .* floor is 60/,
    );
    expect(checkFuzzRuns([run(FUZZ_V2_FLOOR - 1)], true)).toHaveLength(1);
    // A log with no v2 count (an old or doctored one) counts as none.
    expect(checkFuzzRuns([run()], true).join("\n")).toMatch(
      /compared 0 cases on v2/,
    );
    expect(checkFuzzRuns([run(Number.NaN)], true)).toHaveLength(1);
    // Every run in the log is held to it.
    expect(checkFuzzRuns([run(FUZZ_V2_FLOOR), run(0)], true)).toHaveLength(1);
    // Before v2 builds a layer (`current` is null) it takes part in nothing.
    expect(checkFuzzRuns([run(0)], false)).toEqual([]);
  });

  it("adds fuzz cases so v2 always has its floor", () => {
    // The share is added to a run's cases across every layer, never taken
    // from them, and it is a part of a run, not all of it.
    for (const runs of [FUZZ_FLOOR, FUZZ_DEFAULT_RUNS, 1000, 5000]) {
      expect(v2Cases(runs)).toBeGreaterThan(0);
      expect(v2Cases(runs)).toBeLessThan(runs);
    }
    expect(v2Cases(FUZZ_DEFAULT_RUNS)).toBe(82);
    expect(v2Cases(5000)).toBe(2000);
    // Even the smallest run the fuzzer accepts, with a few cases discarded,
    // leaves the floor met.
    expect(v2Cases(FUZZ_FLOOR)).toBeGreaterThanOrEqual(FUZZ_V2_FLOOR + 10);
  });

  it("fails the typecheck when PLUGIN_HOOKS misses a hook", () => {
    // Type-level: diff/hooks.ts asserts the list equals each engine's
    // Plugin hooks. Drop one and the compiler must refuse it.
    const dir = mkdtempSync(join(conformance, "node_modules/.hooks-tamper-"));
    try {
      writeFileSync(
        join(dir, "hooks.ts"),
        readFileSync(join(conformance, "diff/hooks.ts"), "utf8").replace(
          '  "onTraceComplete",\n',
          "",
        ),
      );
      writeFileSync(
        join(dir, "tsconfig.json"),
        JSON.stringify({
          extends: relative(dir, join(conformance, "tsconfig.json")),
          include: [],
          files: ["hooks.ts"],
        }),
      );
      const tsc = spawnSync(
        join(conformance, "node_modules/.bin/tsc"),
        ["--noEmit", "-p", join(dir, "tsconfig.json")],
        { encoding: "utf8" },
      );
      // One error per engine's assertion.
      expect(tsc.status).not.toBe(0);
      expect(tsc.stdout.match(/hooks\.ts\(\d+,\d+\): error/g)).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("aheadOfV1.json", () => {
  let copy: string;
  beforeAll(() => {
    copy = mkdtempSync(join(tmpdir(), "conformance-ahead-"));
    for (const f of ["aheadOfV1.json", "layers.json"]) {
      cpSync(join(conformance, f), join(copy, f));
    }
  });
  afterAll(() => rmSync(copy, { recursive: true, force: true }));
  const withAhead = (tests: unknown) => {
    writeFileSync(join(copy, "aheadOfV1.json"), JSON.stringify({ tests }));

    return checkAheadOfV1(copy).join("\n");
  };

  it("accepts the committed file", () => {
    expect(checkAheadOfV1(conformance)).toEqual([]);
  });

  it("rejects a whole-file wildcard", () => {
    expect(withAhead({ "tests/core/clock.test.ts": "*" })).toMatch(
      /no wildcards/,
    );
  });

  it("rejects a wildcard test name", () => {
    expect(
      withAhead({ "tests/core/clock.test.ts": { "*": "everything" } }),
    ).toMatch(/no test named "\*"/);
  });

  it("rejects an entry without a reason", () => {
    const layers = readJson(join(conformance, "layers.json"));
    const name = Object.keys(
      layers.files["tests/core/clock.test.ts"].tests,
    )[0] as string;
    expect(withAhead({ "tests/core/clock.test.ts": { [name]: "" } })).toMatch(
      /needs a reason/,
    );
  });
});

describe("the vitest config", () => {
  type Config = {
    test: {
      projects: Array<{
        test: Record<string, unknown>;
        resolve?: { alias: unknown[] };
      }>;
    };
  };
  let config: Config;
  beforeAll(async () => {
    config = (await import(join(conformance, "vitest.config.ts"))).default;
  });
  const tamper = (edit: (c: Config) => void) => {
    const copy = structuredClone(config);
    // structuredClone keeps RegExp; alias objects survive.
    edit(copy);

    return checkConfig(copy as never, repoRoot).join("\n");
  };
  const local = (c: Config) =>
    c.test.projects.find(
      (p) => p.test.name === "conformance:local",
    ) as Config["test"]["projects"][number];

  it("accepts the committed config", () => {
    expect(checkConfig(config as never, repoRoot)).toEqual([]);
  });

  it("rejects an extra setup file", () => {
    expect(
      tamper((c) => {
        local(c).test.setupFiles = [
          "helpers/layer-gate.ts",
          "helpers/zz-setup.ts",
        ];
      }),
    ).toMatch(/conformance:local test options differ/);
  });

  it("rejects a global setup", () => {
    expect(
      tamper((c) => {
        local(c).test.globalSetup = ["helpers/global.ts"];
      }),
    ).toMatch(/conformance:local test options differ/);
  });

  it("rejects an include that drops a directory", () => {
    expect(
      tamper((c) => {
        local(c).test.include = [
          ...(local(c).test.include as string[]),
          "!tests/plugins/**",
        ];
      }),
    ).toMatch(/conformance:local test options differ/);
  });

  it("rejects a v2 project that runs the ports or wraps the engine", () => {
    const v2 = (c: Config) =>
      c.test.projects.find(
        (p) => p.test.name === "conformance:v2",
      ) as Config["test"]["projects"][number];
    expect(
      tamper((c) => {
        v2(c).test.include = [
          "tests/**/*.test.ts",
          ...(v2(c).test.include as string[]).slice(1),
        ];
      }),
    ).toMatch(/conformance:v2 test options differ/);
    // The old shim's shape: the root specifier to a module of the suite's.
    expect(
      tamper((c) => {
        (v2(c).resolve as { alias: unknown[] }).alias.unshift({
          find: /^@directive-run\/core$/,
          replacement: join(conformance, "lib/wrapper.ts"),
        });
      }),
    ).toMatch(/conformance:v2 aliases differ/);
    // A feature entry dropped from the aliases.
    expect(
      tamper((c) => {
        const alias = (v2(c).resolve as { alias: { find: RegExp }[] }).alias;
        (v2(c).resolve as { alias: unknown[] }).alias = alias.filter(
          (a) => a.find.source !== "^@directive-run\\/core\\/history$",
        );
      }),
    ).toMatch(/conformance:v2 aliases differ/);
  });

  it("rejects core aliased to another engine", () => {
    expect(
      tamper((c) => {
        const v1 = c.test.projects.find(
          (p) => p.test.name === "conformance:v1",
        );
        (local(c).resolve as { alias: unknown[] }).alias = v1?.resolve
          ?.alias as unknown[];
      }),
    ).toMatch(/conformance:local aliases differ/);
  });

  it("rejects a diff project that stops inlining v1 or narrows its include", () => {
    const diff = (c: Config) =>
      c.test.projects.find(
        (p) => p.test.name === DIFF_PROJECT,
      ) as Config["test"]["projects"][number];
    expect(
      tamper((c) => {
        diff(c).test.server = { deps: { inline: [/@directive-run\+core@/] } };
      }),
    ).toMatch(/conformance:diff differs/);
    expect(
      tamper((c) => {
        diff(c).test.include = ["diff/scenarios/**/*.test.ts"];
      }),
    ).toMatch(/conformance:diff differs/);
    expect(
      tamper((c) => {
        diff(c).test.setupFiles = ["helpers/zz-setup.ts"];
      }),
    ).toMatch(/conformance:diff differs/);
  });

  it("rejects server deps or a dropped project", () => {
    expect(
      tamper((c) => {
        (local(c) as Record<string, unknown>).server = {
          deps: { inline: [/x/] },
        };
      }),
    ).toMatch(/may only hold resolve and test/);
    expect(
      tamper((c) => {
        c.test.projects = c.test.projects.filter(
          (p) => p.test.name !== "conformance:v1:prod",
        );
      }),
    ).toMatch(/projects must be exactly/);
  });
});

describe("the harness lock", () => {
  let root: string;
  let copy: string;
  beforeAll(() => {
    // A repo slice: the conformance harness and the 2.0 codemod it locks,
    // which resolves ts-morph where the real one does.
    root = mkdtempSync(join(tmpdir(), "conformance-lock-"));
    copy = join(root, "packages/conformance");
    cpSync(
      join(repoRoot, "packages/cli/src/lib/migrate-2"),
      join(root, "packages/cli/src/lib/migrate-2"),
      { recursive: true },
    );
    symlinkSync(
      join(repoRoot, "packages/cli/node_modules"),
      join(root, "packages/cli/node_modules"),
    );
    for (const f of [
      "helpers",
      "self",
      "lib",
      "scripts",
      "diff",
      "contracts",
      "vitest.config.ts",
      "tsconfig.json",
      "package.json",
      "aheadOfV1.json",
      "oracle-baseline.json",
      "v1-pin.json",
      "harness.lock.json",
    ]) {
      cpSync(join(conformance, f), join(copy, f), { recursive: true });
    }
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const tampered = (edit: () => void, undo: () => void) => {
    edit();
    try {
      return checkLock(copy).join("\n");
    } finally {
      undo();
    }
  };

  it("accepts the committed harness", () => {
    expect(checkLock(copy)).toEqual([]);
  });

  it("rejects check-expects filtering its own failures", () => {
    const path = join(copy, "lib/check.ts");
    const before = readFileSync(path, "utf8");
    expect(
      tampered(
        () =>
          writeFileSync(
            path,
            before.replace(
              "return { failures, files",
              "return { failures: [], files",
            ),
          ),
        () => writeFileSync(path, before),
      ),
    ).toMatch(/lib\/check\.ts differs/);
  });

  it("rejects a deleted self test", () => {
    const path = join(copy, "self/engine-identity.test.ts");
    const before = readFileSync(path, "utf8");
    expect(
      tampered(
        () => rmSync(path),
        () => writeFileSync(path, before),
      ),
    ).toMatch(/engine-identity\.test\.ts is in the lock but missing/);
  });

  it("rejects an added setup file", () => {
    const path = join(copy, "helpers/zz-setup.ts");
    expect(
      tampered(
        () => writeFileSync(path, "export {};\n"),
        () => rmSync(path),
      ),
    ).toMatch(/helpers\/zz-setup\.ts is not in harness\.lock\.json/);
  });

  it("rejects an edited skip gate and aheadOfV1", () => {
    const gate = join(copy, "helpers/layer-gate.ts");
    const before = readFileSync(gate, "utf8");
    expect(
      tampered(
        () => writeFileSync(gate, before.replace("ctx.skip();", "return;")),
        () => writeFileSync(gate, before),
      ),
    ).toMatch(/layer-gate\.ts differs/);
    const ahead = join(copy, "aheadOfV1.json");
    const aheadBefore = readFileSync(ahead, "utf8");
    expect(
      tampered(
        () =>
          writeFileSync(ahead, '{"tests":{"tests/core/clock.test.ts":"*"}}'),
        () => writeFileSync(ahead, aheadBefore),
      ),
    ).toMatch(/aheadOfV1\.json differs/);
  });

  it("rejects a codemod edit made without oracle:update", () => {
    const path = join(root, "packages/cli/src/lib/migrate-2/rules.ts");
    const before = readFileSync(path, "utf8");
    expect(
      tampered(
        () =>
          writeFileSync(
            path,
            before.replace(
              'export const TODO_PREFIX = "TODO(directive-2):";',
              'export const TODO_PREFIX = "NOTE(directive-2):";',
            ),
          ),
        () => writeFileSync(path, before),
      ),
    ).toMatch(/\.\.\/cli\/src\/lib\/migrate-2\/rules\.ts differs/);
  });

  it("rejects a codemod file added, or importing what the lock does not cover", () => {
    const added = join(root, "packages/cli/src/lib/migrate-2/extra.ts");
    expect(
      tampered(
        () => writeFileSync(added, "export {};\n"),
        () => rmSync(added),
      ),
    ).toMatch(/migrate-2\/extra\.ts is not in harness\.lock\.json/);
    const engine = join(root, "packages/cli/src/lib/migrate-2/engine.ts");
    const before = readFileSync(engine, "utf8");
    const text = tampered(
      () =>
        writeFileSync(
          engine,
          `import "../outside.js";\nimport "picocolors";\n${before}`,
        ),
      () => writeFileSync(engine, before),
    );
    expect(text).toMatch(
      /migrate-2\/engine\.ts imports \.\.\/outside\.js, which harness\.lock\.json does not cover/,
    );
    expect(text).toMatch(/imports picocolors, which harness\.lock\.json/);
  });

  it("rejects the codemod running on a ts-morph the lock does not pin", () => {
    const path = join(copy, "harness.lock.json");
    const before = readFileSync(path, "utf8");
    const lock = JSON.parse(before) as { runtime: Record<string, string> };
    lock.runtime["ts-morph"] = "27.0.2";
    expect(
      tampered(
        () => writeFileSync(path, JSON.stringify(lock)),
        () => writeFileSync(path, before),
      ),
    ).toMatch(
      /the codemod runs on ts-morph 28\.0\.0, but harness\.lock\.json pins 27\.0\.2/,
    );
  });

  // An engine PR may change the lock alongside a signed divergence
  // (lib/guard.ts rule 3). The changed-file list says no other harness file
  // changed; this says the lock cannot claim otherwise.
  it("rejects a lock edited for files that did not change", () => {
    const path = join(copy, "harness.lock.json");
    const before = readFileSync(path, "utf8");
    const edit = (change: (files: Record<string, string>) => void) => {
      const lock = JSON.parse(before) as { files: Record<string, string> };
      change(lock.files);

      return tampered(
        () => writeFileSync(path, JSON.stringify(lock)),
        () => writeFileSync(path, before),
      );
    };
    expect(edit((f) => (f["diff/compare.ts"] = "0".repeat(64)))).toMatch(
      /diff\/compare\.ts differs from harness\.lock\.json/,
    );
    expect(edit((f) => Reflect.deleteProperty(f, "lib/census.ts"))).toMatch(
      /lib\/census\.ts is not in harness\.lock\.json/,
    );
    expect(edit((f) => (f["diff/extra.ts"] = "0".repeat(64)))).toMatch(
      /diff\/extra\.ts is in the lock but missing/,
    );
  });
});

describe("the oracle guard", () => {
  let copy: string;
  beforeAll(() => {
    copy = mkdtempSync(join(tmpdir(), "conformance-guard-"));
    for (const f of [
      "layers.rules.json",
      "layers.json",
      "oracle-baseline.json",
    ]) {
      cpSync(join(conformance, f), join(copy, f));
    }
  });
  afterAll(() => rmSync(copy, { recursive: true, force: true }));
  const OWN_WRITE = "tests/core/resolver-satisfied-by-own-write.test.ts";
  const withRules = (
    edit: (rules: { rules: Record<string, Record<string, unknown>> }) => void,
  ) => {
    const path = join(copy, "layers.rules.json");
    const before = readFileSync(path, "utf8");
    const rules = JSON.parse(before);
    edit(rules);
    writeFileSync(path, JSON.stringify(rules));
    try {
      return checkBaseline(copy).join("\n");
    } finally {
      writeFileSync(path, before);
    }
  };

  it("accepts the committed rules", () => {
    expect(checkBaseline(copy)).toEqual([]);
  });

  it("rejects unpinning a correctness file", () => {
    expect(
      withRules((r) => {
        (r.rules[OWN_WRITE] as Record<string, unknown>).pin = false;
      }),
    ).toMatch(/resolver-satisfied-by-own-write\.test\.ts was unpinned/);
  });

  it("rejects dropping an instrument", () => {
    expect(
      withRules((r) => {
        (r.rules[OWN_WRITE] as Record<string, unknown>).instruments = [];
      }),
    ).toMatch(/instrument "option plugins" was dropped/);
  });

  it("rejects a new allowAbove", () => {
    expect(
      withRules((r) => {
        const rule = r.rules[OWN_WRITE] as {
          allowAbove: Record<string, string>;
        };
        rule.allowAbove["option plugins"] = "convenient";
      }),
    ).toMatch(/allowAbove "option plugins" was added/);
  });

  it("rejects a correctness test moved up a layer", () => {
    const path = join(copy, "layers.json");
    const before = readFileSync(path, "utf8");
    const layers = JSON.parse(before);
    const tests = layers.files[OWN_WRITE].tests;
    const name = Object.keys(tests).find(
      (k) => tests[k].layer === "L2",
    ) as string;
    tests[name].layer = "L13";
    writeFileSync(path, JSON.stringify(layers));
    try {
      expect(checkBaseline(copy).join("\n")).toMatch(/moved up from L2 to L13/);
    } finally {
      writeFileSync(path, before);
    }
  });

  it("allows tightening: a new pin", () => {
    expect(
      withRules((r) => {
        (r.rules["tests/core/clock.test.ts"] as Record<string, unknown>).pin =
          true;
      }),
    ).toBe("");
  });

  it("needs the label for any harness change, lock untouched or not", () => {
    for (const path of [
      // The reviewer's attack: a stubbed census and a swap setup file, with
      // the lock left alone.
      "packages/conformance/scripts/census.ts",
      "packages/conformance/helpers/zz-setup.ts",
      "packages/conformance/harness.lock.json",
      "packages/conformance/oracle-baseline.json",
      "packages/conformance/layers.rules.json",
      "packages/conformance/v1-pin.json",
      "packages/cli/src/lib/migrate-2/engine.ts",
      "packages/cli/src/lib/migrate-2/rules.ts",
      ".github/workflows/ci.yml",
      ".github/workflows/oracle-guard.yml",
      "package.json",
      "pnpm-workspace.yaml",
      ".npmrc",
    ]) {
      expect(checkPullRequest([path], []).join("\n"), path).toMatch(
        /needs the oracle-change label/,
      );
      expect(checkPullRequest([path], ["oracle-change"]), path).toEqual([]);
    }
  });

  it("does not need the label for ports, docs or other packages", () => {
    expect(
      checkPullRequest(
        [
          "packages/conformance/tests/core/clock.test.ts",
          "packages/conformance/v2/tests/core/clock.test.ts",
          "packages/conformance/v2/codemodTodo.json",
          "packages/conformance/README.md",
          "packages/conformance/layers.json",
          "packages/cli/src/commands/migrate.ts",
          "packages/core/src/core/engine.ts",
          "packages/react/package.json",
        ],
        [],
      ),
    ).toEqual([]);
  });

  describe("pnpm-lock.yaml", () => {
    const base = readFileSync(join(repoRoot, "pnpm-lock.yaml"), "utf8");
    const changed = ["pnpm-lock.yaml"];
    const edit = (from: string, to: string) => {
      const head = base.replace(from, to);
      expect(head).not.toBe(base);

      return checkPullRequest(changed, [], { base, head }).join("\n");
    };

    it("needs the label when the release the alias resolves changes", () => {
      expect(
        edit(
          "  '@directive-run/core@1.35.0':\n    resolution: {integrity: sha512-",
          "  '@directive-run/core@1.35.0':\n    resolution: {integrity: sha512-X",
        ),
      ).toMatch(/pnpm-lock\.yaml \(directive-v1 \/ vitest entries\)/);
    });

    it("needs the label when vitest moves", () => {
      expect(edit("\n  vitest@3.2.7:\n", "\n  vitest@3.2.8:\n")).toMatch(
        /needs the oracle-change label/,
      );
    });

    it("needs the label for an override", () => {
      expect(
        edit(
          "\nimporters:\n",
          "\noverrides:\n  '@directive-run/core': 1.34.1\n\nimporters:\n",
        ),
      ).toMatch(/needs the oracle-change label/);
    });

    it("needs the label when the codemod's ts-morph moves", () => {
      expect(
        edit(
          "  ts-morph@28.0.0:\n    resolution: {integrity: sha512-",
          "  ts-morph@28.0.0:\n    resolution: {integrity: sha512-X",
        ),
      ).toMatch(/needs the oracle-change label/);
    });

    it("does not need it for an unrelated package", () => {
      expect(
        edit(
          "  '@emnapi/runtime@1.11.3':\n    resolution: {integrity: sha512-",
          "  '@emnapi/runtime@1.11.3':\n    resolution: {integrity: sha512-X",
        ),
      ).toBe("");
    });
  });

  it("keeps engine and oracle changes in separate PRs, label or not", () => {
    for (const harness of [
      "packages/conformance/vitest.config.ts",
      "packages/conformance/helpers/layer-gate.ts",
      "packages/conformance/self/engine-identity.test.ts",
      "packages/conformance/lib/check.ts",
      "packages/conformance/scripts/census.ts",
      "packages/conformance/layers.rules.json",
      "packages/conformance/aheadOfV1.json",
      "packages/conformance/tsconfig.json",
      "packages/cli/src/lib/migrate-2/rules.ts",
    ]) {
      const changed = ["packages/core-next/src/kernel.ts", harness];
      expect(checkPullRequest(changed, ["oracle-change"]).join("\n")).toMatch(
        /changes packages\/core-next and the conformance harness/,
      );
    }
    expect(
      checkPullRequest(
        [
          "packages/core-next/src/kernel.ts",
          "packages/conformance/tests/core/clock.test.ts",
        ],
        [],
      ),
    ).toEqual([]);
  });

  // Rule 3's one exception (Jason, 2026-11-01): signed divergences may land
  // with the engine change that makes them visible.
  describe("signed divergences alongside packages/core-next", () => {
    const engine = "packages/core-next/src/kernel.ts";
    const div = "packages/conformance/diff/divergences.json";
    const lock = "packages/conformance/harness.lock.json";
    const label = ["oracle-change"];
    const entry = {
      id: "d1",
      scenario: "warn-on-write",
      stream: "warnings",
      kind: "warning",
      reason: "2.0 warns once per key, as approved",
      approvedBy: "Jason",
      date: "2026-11-01",
    };
    const other = { ...entry, id: "d0", kind: "error" };
    const text = (...entries: unknown[]) => JSON.stringify(entries);
    const guard = (
      base: string | null,
      head: string | null,
      changed = [engine, div, lock],
      labels = label,
    ) =>
      checkPullRequest(changed, labels, undefined, undefined, { base, head });

    it("passes a signed new entry, with or without the lock", () => {
      expect(guard(text(other), text(other, entry))).toEqual([]);
      expect(guard(text(), text(entry), [engine, div])).toEqual([]);
      expect(guard(null, text(entry))).toEqual([]);
    });

    it("passes a changed entry signed afresh, and ignores key order", () => {
      const widened = {
        ...entry,
        reason: "2.0 warns once per key and path",
        date: "2026-11-02",
      };
      expect(guard(text(entry), text(widened))).toEqual([]);
      expect(
        guard(
          text(entry),
          text({ ...widened, date: entry.date, approvedBy: "Jason Comes" }),
        ),
      ).toEqual([]);
      const { id, ...rest } = entry;
      expect(guard(text(entry), text({ ...rest, id }))).toEqual([]);
    });

    it("still needs the oracle-change label", () => {
      expect(guard(text(), text(entry), undefined, []).join("\n")).toMatch(
        /needs the oracle-change label/,
      );
    });

    it("fails an unsigned new entry", () => {
      const { approvedBy: _, ...unsigned } = entry;
      expect(guard(text(), text(unsigned)).join("\n")).toMatch(
        /adds d1 without approvedBy/,
      );
      expect(
        guard(text(), text({ ...entry, approvedBy: " " })).join("\n"),
      ).toMatch(/adds d1 without approvedBy/);
    });

    it("fails a changed entry whose approvedBy was removed", () => {
      const { approvedBy: _, ...unsigned } = entry;
      expect(guard(text(entry), text(unsigned)).join("\n")).toMatch(
        /changes d1 without approvedBy/,
      );
      expect(
        guard(text(entry), text({ ...entry, approvedBy: "" })).join("\n"),
      ).toMatch(/changes d1 without approvedBy/);
    });

    it("fails a changed entry that keeps its old signature and date", () => {
      const { kind: _, ...widened } = entry;
      expect(guard(text(entry), text(widened)).join("\n")).toMatch(
        /changes d1 but keeps its old approvedBy and date/,
      );
      expect(
        guard(text(entry), text({ ...entry, reason: "wider" })).join("\n"),
      ).toMatch(/needs a fresh sign-off/);
    });

    it("checks the added entry when one is removed or renamed", () => {
      const { approvedBy: _, ...unsigned } = entry;
      expect(
        guard(text(other, entry), text(entry, { ...unsigned, id: "d9" })).join(
          "\n",
        ),
      ).toMatch(/adds d9 without approvedBy/);
      expect(
        guard(text(entry), text({ ...unsigned, id: "d2" })).join("\n"),
      ).toMatch(/adds d2 without approvedBy/);
    });

    it("passes a removed entry: removal only tightens the oracle", () => {
      expect(guard(text(other, entry), text(entry))).toEqual([]);
      expect(guard(text(other), text(), [engine, div])).toEqual([]);
    });

    it("fails divergences.json with any other harness file", () => {
      for (const harness of [
        "packages/conformance/diff/compare.ts",
        "packages/conformance/diff/scenario.ts",
        "packages/conformance/lib/census.ts",
        "packages/conformance/lib/guard.ts",
        "packages/conformance/scripts/census.ts",
        "packages/conformance/layers.rules.json",
        "packages/conformance/oracle-baseline.json",
      ]) {
        expect(
          guard(text(), text(entry), [engine, div, lock, harness]).join("\n"),
          harness,
        ).toMatch(
          /changes packages\/core-next and the conformance harness \(packages\/conformance\//,
        );
      }
    });

    it("fails harness.lock.json without divergences.json", () => {
      expect(guard(null, null, [engine, lock]).join("\n")).toMatch(
        /harness\.lock\.json without diff\/divergences\.json/,
      );
    });

    it("fails closed on a head it cannot read", () => {
      for (const [head, why] of [
        ["[{", /not valid JSON at the head/],
        ['{"d1": {}}', /must be an array at the head/],
        [text({ ...entry, id: "" }), /entry 0 has no id at the head/],
        [text(entry, entry), /duplicate id d1 at the head/],
        [null, /deleted at the head/],
      ] as const) {
        expect(guard(text(), head).join("\n"), String(head)).toMatch(why);
      }
      expect(guard("[{", text(entry)).join("\n")).toMatch(
        /not valid JSON at the base/,
      );
      expect(
        checkPullRequest([engine, div], label, undefined, undefined).join("\n"),
      ).toMatch(
        /divergences\.json changed but its base and head were not provided/,
      );
    });

    it("leaves harness-only PRs as they were", () => {
      const { approvedBy: _, ...unsigned } = entry;
      // The census, not the PR guard, judges entries when core-next is
      // untouched.
      for (const data of [
        { base: text(entry), head: text(unsigned) },
        { base: text(entry), head: "[{" },
        undefined,
      ]) {
        expect(
          checkPullRequest([div, lock], label, undefined, undefined, data),
        ).toEqual([]);
        expect(
          checkPullRequest(
            [div, "packages/conformance/diff/compare.ts"],
            [],
            undefined,
            undefined,
            data,
          ).join("\n"),
        ).toMatch(/needs the oracle-change label/);
      }
    });
  });

  // Rule 3's third exception (Jason, 2026-12-05 and 2026-12-06): the named
  // stacked feature steps, listed in contracts/stacked-steps.json as the
  // base has it, may carry engine and harness together.
  describe("stacked feature steps alongside packages/core-next", () => {
    const engine = "packages/core-next/src/kernel.ts";
    const harness = "packages/conformance/contracts/lib/next-surface.ts";
    const lock = "packages/conformance/harness.lock.json";
    const div = "packages/conformance/diff/divergences.json";
    const unshippedPath = "packages/conformance/contracts/next-unshipped.json";
    const listPath = "packages/conformance/contracts/stacked-steps.json";
    const label = ["oracle-change"];
    const committed = readFileSync(
      join(conformance, "contracts/stacked-steps.json"),
      "utf8",
    );
    const step = (pr: number, head: string) => ({
      pr,
      head,
      step: "B6-x",
      records: "#1",
      approved: "Jason, 2026-12-05",
    });
    const list = (...steps: unknown[]) => JSON.stringify({ steps });
    // The list as it stood while the B6 steps were open. The committed list
    // is empty now that all five have landed, so the exception's own tests
    // run against this copy and the committed list is tested on its own.
    const b6 = list(
      step(461, "b6/seam-inspect-distributable"),
      step(464, "b6/observe-meta"),
      step(467, "b6/history"),
      step(468, "b6/trace"),
      step(476, "b6/dynamic"),
    );
    const listed = { number: 461, head: "b6/seam-inspect-distributable" };
    const guard = (
      opts: {
        number?: number;
        head?: string;
        base?: string;
        steps?: string | null;
        changed?: string[];
        labels?: string[];
        divergences?: { base: string | null; head: string | null };
        unshipped?: { base: string | null; head: string | null };
      } = {},
    ) =>
      checkPullRequest(
        opts.changed ?? [engine, harness, lock],
        opts.labels ?? label,
        undefined,
        undefined,
        opts.divergences,
        opts.unshipped,
        {
          pr: {
            number: opts.number ?? listed.number,
            head: opts.head ?? listed.head,
            base: opts.base ?? "main",
          },
          steps: opts.steps === undefined ? b6 : opts.steps,
        },
      ).join("\n");
    const rule3 = /changes packages\/core-next and the conformance harness/;

    it("passes a listed PR into main with engine and harness files and the label", () => {
      expect(guard()).toBe("");
      for (const [number, head] of [
        [464, "b6/observe-meta"],
        [467, "b6/history"],
        [468, "b6/trace"],
      ] as const) {
        expect(guard({ number, head }), head).toBe("");
      }
    });

    it("still needs the oracle-change label", () => {
      expect(guard({ labels: [] })).toMatch(/needs the oracle-change label/);
    });

    it("fails rule 3 for a wrong number, a wrong head or a base other than main", () => {
      expect(guard({ number: 462 })).toMatch(rule3);
      const wrongHead = guard({ head: "b6/seam-inspect-distributable-2" });
      expect(wrongHead).toMatch(rule3);
      expect(wrongHead).toMatch(
        /lists #461 for branch b6\/seam-inspect-distributable, but its head is/,
      );
      const offMain = guard({ base: "b6/observe-meta" });
      expect(offMain).toMatch(rule3);
      expect(offMain).toMatch(/targets b6\/observe-meta, not main/);
      // Bases that only look like main are not main.
      for (const base of ["main-2", "release/main", "xmain"]) {
        const lookalike = guard({ base });
        expect(lookalike, base).toMatch(rule3);
        expect(lookalike, base).toContain(`targets ${base}, not main`);
      }
      // Another entry's head under a listed number is not that entry.
      expect(guard({ number: 461, head: "b6/history" })).toMatch(rule3);
    });

    it("reads the list from the base, never the head", () => {
      const dir = mkdtempSync(join(tmpdir(), "stacked-"));
      try {
        const base = join(dir, "base");
        const head = join(dir, "head");
        for (const [root, text] of [
          [base, list(step(464, "b6/observe-meta"))],
          [head, list(step(464, "b6/observe-meta"), step(999, "x/sneak"))],
        ] as const) {
          mkdirSync(join(root, "contracts"), { recursive: true });
          writeFileSync(join(root, "contracts/stacked-steps.json"), text);
        }
        const baseText = readStackedSteps(base);
        expect(baseText).toBe(list(step(464, "b6/observe-meta")));
        // The head lists #999; the base does not, so rule 3 holds, even
        // when the PR itself adds the entry.
        expect(
          guard({
            number: 999,
            head: "x/sneak",
            steps: baseText,
            changed: [engine, harness, listPath, lock],
          }),
        ).toMatch(rule3);
        expect(readStackedSteps(join(dir, "absent"))).toBeNull();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    // The wiring, not just the helper: run scripts/oracle-guard.ts --pr as the
    // workflow does, with fetch stubbed to serve the PR's files and, at the
    // head sha only, a list that adds the PR. The script must judge from its
    // checkout's list and never ask the API for the head's.
    it("the PR-mode script reads the list from its checkout, never the head", () => {
      const dir = mkdtempSync(join(tmpdir(), "oracle-guard-pr-"));
      try {
        const stub = join(dir, "stub.mjs");
        writeFileSync(
          stub,
          `const files = JSON.parse(process.env.FAKE_FILES);
const contents = JSON.parse(process.env.FAKE_CONTENTS);
globalThis.fetch = async (url) => {
  const u = new URL(url);
  console.log("[fetch] " + u.pathname + u.search);
  if (u.pathname.endsWith("/files")) {
    return new Response(JSON.stringify(files.map((filename) => ({ filename }))));
  }
  const key = u.pathname.split("/contents/")[1] + "@" + u.searchParams.get("ref");
  return key in contents ? new Response(contents[key]) : new Response("nf", { status: 404 });
};
`,
        );
        const run = (number: number, head: string, changed: string[]) => {
          const event = join(dir, "event.json");
          writeFileSync(
            event,
            JSON.stringify({
              repository: { full_name: "o/r" },
              pull_request: {
                number,
                head: { sha: "HEADSHA", ref: head },
                base: { sha: "BASESHA", ref: "main" },
                labels: [{ name: "oracle-change" }],
              },
            }),
          );
          const r = spawnSync(
            join(conformance, "node_modules/.bin/tsx"),
            [
              "--import",
              stub,
              join(conformance, "scripts/oracle-guard.ts"),
              "--pr",
            ],
            {
              cwd: conformance,
              encoding: "utf8",
              env: {
                ...process.env,
                GITHUB_EVENT_PATH: event,
                GH_TOKEN: "x",
                FAKE_FILES: JSON.stringify(changed),
                FAKE_CONTENTS: JSON.stringify({
                  [`${listPath}@HEADSHA`]: list(
                    step(listed.number, listed.head),
                    step(999, "x/sneak"),
                  ),
                }),
              },
            },
          );
          return { status: r.status, out: r.stdout + r.stderr };
        };
        // Control: the script passes a labelled harness-only PR, so the
        // failures below are rule 3, not a script that fails everything.
        const ok = run(listed.number, listed.head, [harness, lock]);
        expect(ok.out).toMatch(/\[oracle-guard\] ok/);
        expect(ok.status, ok.out).toBe(0);
        // The checkout's list is empty (every B6 step has landed), so no PR
        // gets the exception: not #461, which the head's copy still names,
        // and not #999, named only by the head's copy, whether or not it
        // changes it.
        for (const [number, head, changed] of [
          [listed.number, listed.head, [engine, harness, lock]],
          [999, "x/sneak", [engine, harness, lock]],
          [999, "x/sneak", [engine, harness, listPath, lock]],
        ] as const) {
          const sneak = run(number, head, [...changed]);
          expect(sneak.out).toMatch(
            new RegExp(`\\[fetch\\] /repos/o/r/pulls/${number}/files`),
          );
          expect(sneak.out).toContain(
            `[oracle-guard] PR #${number} (${head} -> main)`,
          );
          expect(sneak.out).toMatch(rule3);
          expect(sneak.out).not.toMatch(/contents\/[^\s]*stacked-steps\.json/);
          expect(sneak.status, sneak.out).toBe(1);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);

    it("fails closed on a list it cannot read", () => {
      for (const [steps, why] of [
        [null, /stacked-steps\.json is missing from the base/],
        ["{", /not valid JSON at the base/],
        [
          JSON.stringify([step(461, listed.head)]),
          /must be an object with a steps array/,
        ],
        [JSON.stringify({ steps: {} }), /must be an object with a steps array/],
        [
          list({ ...step(461, listed.head), pr: "461" }),
          /step 0 needs a pr number/,
        ],
        [
          list({ ...step(461, listed.head), pr: 461.5 }),
          /step 0 needs a pr number/,
        ],
        [
          list({ ...step(461, listed.head), head: "" }),
          /step 0 needs a pr number/,
        ],
        [
          list({ ...step(461, listed.head), approved: " " }),
          /step 0 needs a pr number/,
        ],
        [list(step(1, "a"), null), /step 1 needs a pr number/],
        [
          list(step(461, listed.head), step(461, listed.head)),
          /lists #461 twice/,
        ],
      ] as const) {
        const out = guard({ steps });
        expect(out, String(steps)).toMatch(rule3);
        expect(out, String(steps)).toMatch(why);
        expect(out, String(steps)).toMatch(/no stacked-step exception applies/);
      }
      // A good list passes the same PR.
      expect(guard({ steps: list(step(461, listed.head)) })).toBe("");
    });

    it("still checks signatures when divergences.json changes", () => {
      const entry = {
        id: "d1",
        scenario: "warn-on-write",
        stream: "warnings",
        kind: "warning",
        reason: "2.0 warns once per key",
        date: "2026-12-06",
      };
      const changed = [engine, harness, div, lock];
      expect(
        guard({
          changed,
          divergences: { base: "[]", head: JSON.stringify([entry]) },
        }),
      ).toMatch(/adds d1 without approvedBy/);
      expect(guard({ changed, divergences: undefined })).toMatch(
        /divergences\.json changed but its base and head were not provided/,
      );
      expect(
        guard({
          changed,
          divergences: {
            base: "[]",
            head: JSON.stringify([{ ...entry, approvedBy: "Jason" }]),
          },
        }),
      ).toBe("");
    });

    it("still checks next-unshipped.json for pure removal", () => {
      const changed = [engine, harness, unshippedPath, lock];
      const base = JSON.stringify({ $comment: "c", a: "L1", b: "L2" });
      expect(
        guard({
          changed,
          unshipped: {
            base,
            head: JSON.stringify({ $comment: "c", a: "L1", b: "L2", z: "L1" }),
          },
        }),
      ).toMatch(/adds z/);
      expect(
        guard({
          changed,
          unshipped: { base, head: JSON.stringify({ $comment: "c", a: "L1" }) },
        }),
      ).toBe("");
    });

    it("may not change the list itself", () => {
      expect(guard({ changed: [engine, harness, listPath, lock] })).toMatch(
        /a stacked step may not change contracts\/stacked-steps\.json/,
      );
    });

    it("commits only the 2.0.0 release split, with the owner's approval", () => {
      const parsed = JSON.parse(committed) as {
        $comment: string;
        steps: { pr: number; head: string; approved: string }[];
      };
      expect(parsed.steps.map((s) => [s.pr, s.head])).toEqual([
        [495, "release/2.0"],
      ]);
      expect(parsed.steps[0]?.approved).toMatch(
        /^Jason, 2026-12-30: "I ratify R4 at 35\.2%\. Approve the swap entry\./,
      );
      expect(
        guard({ number: 495, head: "release/2.0", steps: committed }),
      ).toBe("");
      expect(parsed.$comment).toMatch(/"Build the exception \(Recommended\)"/);
      expect(parsed.$comment).toMatch(
        /Entries are removed once their step lands/,
      );
    });

    it("gives no exception to the landed B6 steps", () => {
      for (const steps of [committed, list()]) {
        for (const [number, head] of [
          [461, "b6/seam-inspect-distributable"],
          [464, "b6/observe-meta"],
          [467, "b6/history"],
          [468, "b6/trace"],
          [476, "b6/dynamic"],
        ] as const) {
          const out = guard({ number, head, steps });
          expect(out, `#${number}`).toMatch(rule3);
          // Not listed is not a malformed list: no reason is added.
          expect(out, `#${number}`).not.toMatch(
            /no stacked-step exception applies/,
          );
        }
      }
      // The same PR without the engine needs only the label.
      expect(guard({ steps: committed, changed: [harness, lock] })).toBe("");
    });
  });
});

describe("the v1 pin", () => {
  let copy: string;
  const pin = () => readJson(join(conformance, "v1-pin.json"));
  const lockfile = readFileSync(join(repoRoot, "pnpm-lock.yaml"), "utf8");
  beforeAll(() => {
    copy = mkdtempSync(join(tmpdir(), "conformance-v1-"));
    cpSync(join(conformance, "node_modules/directive-v1"), copy, {
      recursive: true,
      dereference: true,
    });
  });
  afterAll(() => rmSync(copy, { recursive: true, force: true }));
  const check = (overrides: Partial<Parameters<typeof checkV1Pin>[0]> = {}) =>
    checkV1Pin({
      pin: pin(),
      pinnedVersion: pin().version,
      lockfile,
      packageDir: copy,
      ...overrides,
    }).join("\n");

  it("accepts the installed release", () => {
    expect(check()).toBe("");
  });

  it("rejects a patched file", () => {
    const file = join(copy, "dist/development/index.js");
    const before = readFileSync(file, "utf8");
    writeFileSync(file, `${before}\n// patched\n`);
    try {
      expect(check()).toMatch(
        /dist\/development\/index\.js differs from the npm tarball/,
      );
    } finally {
      writeFileSync(file, before);
    }
  });

  it("rejects an added file", () => {
    const file = join(copy, "dist/extra.js");
    writeFileSync(file, "export {};\n");
    try {
      expect(check()).toMatch(/dist\/extra\.js is not in the npm tarball/);
    } finally {
      rmSync(file);
    }
  });

  it("rejects a lockfile that resolves a different tarball", () => {
    expect(
      check({
        lockfile: lockfile.replace(
          "  '@directive-run/core@1.35.0':\n    resolution: {integrity: sha512-",
          "  '@directive-run/core@1.35.0':\n    resolution: {integrity: sha512-X",
        ),
      }),
    ).toMatch(/pnpm-lock\.yaml records sha512-X/);
  });

  it("rejects an alias moved without re-pinning", () => {
    expect(check({ pinnedVersion: "1.36.0" })).toMatch(/run pin:v1/);
  });
});
