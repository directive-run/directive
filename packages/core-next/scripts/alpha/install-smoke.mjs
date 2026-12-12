// Install smoke for a 2.0 tarball (RELEASING.md, "alpha.0 as a tarball" and
// "beta.0 as a tarball").
//
// In an empty scratch directory: `npm install <tarball>`, then load every
// subpath of the installed package with `import` and with `require`, under
// each of the three builds (no condition, `development`, `production`). Each
// load must
// - resolve to the build and module format it asked for (.js or .cjs, inside
//   dist/development/ or dist/production/ for those conditions),
// - export only 1.35's runtime names for that subpath, read from
//   packages/conformance/contracts/api-surface.json: all of them, except on
//   `.` and `./internals`, which leave out what 2.0 has not built (counted
//   and listed, not failed; P3-F3 put stubs only on the other entries),
//   plus 2.0's additions: the ten feature entries (MIGRATION.md), each
//   exporting its one factory, and `FEATURE` and `hasFeature` on `.`,
// - and, for any subpath listed in STUBS, throw E_FEATURE_MISSING from
//   every function it exports.
// Then publint (strict) on the installed package and are-the-types-wrong
// (`node16` profile, as scripts/check-packages.ts uses for 1.x) on the tarball.
//
// For a version past alpha (a beta, from `--version`), also, through the
// public API only:
// - in ESM and CJS under each build, an unconfigured `system.history` and
//   `onHistoryChange` throw E_FEATURE_MISSING, a configured `history()`
//   snapshots and goes back, an unwrapped module source throws
//   E_FEATURE_MISSING at createSystem and a `source()`-wrapped one publishes;
// - types: a .mts and a .cts consumer compile with tsc (nodenext, strict, lib
//   check on) against the installed package, and calling a member of history
//   on a system built without it is a type error (`@ts-expect-error` there,
//   and a copy without it must fail naming "@directive-run/core/history").
//
// Usage: pnpm --filter @directive-run/core-next smoke:alpha <tarball> [--version <v>] [--keep]
//   --version   the version the tarball must hold (default 2.0.0-alpha.0)
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { positionals, releaseOf } from "./release.mjs";

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const args = process.argv.slice(2);
const [tarballArg] = positionals(args, ["--version"]);
if (!tarballArg) {
  console.error("usage: smoke:alpha <tarball> [--version <v>] [--keep]");
  process.exit(2);
}
const tarball = resolve(process.env.INIT_CWD ?? process.cwd(), tarballArg);
const release = releaseOf(args, {
  name: "@directive-run/core",
  fallback: "2.0.0-alpha.0",
});
// The ten feature entries (MIGRATION.md, "Feature imports at a glance"):
// each exports one factory named after it.
const FEATURES = [
  "batch",
  "distributable",
  "dynamic",
  "history",
  "inspect",
  "meta",
  "observe",
  "predicates",
  "source",
  "trace",
];
// 2.0's runtime additions to 1.35's names, per subpath.
const ADDED = {
  ".": ["FEATURE", "hasFeature"],
  ...Object.fromEntries(FEATURES.map((name) => [`./${name}`, [name]])),
};

const STUBS = [];
const PARTIAL = new Set([".", "./internals"]);
const notBuilt = {};
const TYPE_KINDS = new Set(["InterfaceDeclaration", "TypeAliasDeclaration"]);
const surface = JSON.parse(
  readFileSync(
    join(repoRoot, "packages/conformance/contracts/api-surface.json"),
    "utf8",
  ),
);
// 1.35's runtime exports per subpath: every export that is not type-only.
const expected = Object.fromEntries(
  Object.entries(surface).map(([subpath, names]) => [
    subpath,
    Object.entries(names)
      .filter(
        ([name, sig]) =>
          !name.startsWith("#ref:") && !TYPE_KINDS.has(sig.split(" ", 1)[0]),
      )
      .map(([name]) => name)
      .sort(),
  ]),
);
for (const [subpath, names] of Object.entries(ADDED)) {
  expected[subpath] = [...(expected[subpath] ?? []), ...names].sort();
}
const subpaths = Object.keys(expected).sort();

const dir = mkdtempSync(join(tmpdir(), `directive-${release.stage}-smoke-`));
const failures = [];
const fail = (message) => failures.push(message);

// What a feature does through the public API, configured and not: one probe
// per module system, run under each build. `load` reads a specifier.
const featureProbe = (load) => `
const { createModule, createSystem, hasFeature, t } = ${load('"@directive-run/core"')};
const { history } = ${load('"@directive-run/core/history"')};
const { source } = ${load('"@directive-run/core/source"')};
const tick = () => new Promise((done) => setTimeout(done, 0));
const code = (fn) => {
  try { fn(); return "no throw"; } catch (e) { return e?.code ?? String(e); }
};
const mod = (id, sources) => createModule(id, {
  schema: { facts: { n: t.number() }, derivations: {}, events: { bump: {} }, requirements: {} },
  init: (facts) => { facts.n = 0; },
  events: { bump: (facts) => { facts.n += 1; } },
  ...(sources && { sources }),
});
const feed = () => ({ attach: (publish) => { publish("bump"); return () => {}; } });
const out = {};
const bare = createSystem({ module: mod("bare") });
out.bareHistory = code(() => bare.history);
out.bareOnHistoryChange = code(() => bare.onHistoryChange);
out.bareHasHistory = hasFeature(bare, history);
bare.destroy();
const on = createSystem({ module: mod("on"), history: history({ maxSnapshots: 5 }) });
on.start();
for (let i = 0; i < 3; i++) { on.events.bump(); await tick(); }
out.hasHistory = hasFeature(on, history);
out.n = on.facts.n;
out.snapshots = on.history.snapshots.length;
on.history.goBack(1);
out.nAfterGoBack = on.facts.n;
on.destroy();
out.unwrappedSource = code(() => createSystem({ module: mod("raw", { feed: feed() }) }));
const wrapped = createSystem({ module: mod("wrapped", { feed: source(feed()) }) });
wrapped.start();
out.sourceN = wrapped.facts.n;
wrapped.destroy();
console.log(JSON.stringify(out));
`;
const FEATURE_WANT = {
  bareHistory: "E_FEATURE_MISSING",
  bareOnHistoryChange: "E_FEATURE_MISSING",
  bareHasHistory: false,
  hasHistory: true,
  n: 3,
  nAfterGoBack: 2,
  unwrappedSource: "E_FEATURE_MISSING",
  sourceN: 1,
};

function checkFeatures(dir) {
  writeFileSync(
    join(dir, "feature.mjs"),
    featureProbe((spec) => `await import(${spec})`),
  );
  writeFileSync(
    join(dir, "feature.cjs"),
    `(async () => {${featureProbe((spec) => `require(${spec})`)}})().catch((e) => { console.error(e); process.exit(1); });`,
  );
  for (const condition of ["default", "development", "production"]) {
    for (const probe of ["feature.mjs", "feature.cjs"]) {
      const label = `features ${probe.endsWith(".cjs") ? "require" : "import"} ${condition}`;
      const flags =
        condition === "default" ? [] : [`--conditions=${condition}`];
      let got;
      try {
        got = JSON.parse(
          execFileSync("node", [...flags, probe], {
            cwd: dir,
            encoding: "utf8",
            stdio: "pipe",
          }),
        );
      } catch (error) {
        fail(`${label}: ${error.stderr || error.message}`);
        console.log(`✗ ${label}`);
        continue;
      }
      const problems = Object.entries(FEATURE_WANT)
        .filter(([key, want]) => got[key] !== want)
        .map(([key, want]) => `${key} ${got[key]}, wanted ${want}`);
      if (!(got.snapshots > 0)) {
        problems.push(`history kept ${got.snapshots} snapshots`);
      }
      for (const problem of problems) {
        fail(`${label}: ${problem}`);
      }
      console.log(
        `${problems.length ? "✗" : "✓"} ${label.padEnd(36)} unconfigured history ${got.bareHistory}, history() ${got.snapshots} snapshots, goBack ${got.n}->${got.nAfterGoBack}, unwrapped source ${got.unwrappedSource}, source() published ${got.sourceN}`,
      );
    }
  }
}

// A consumer that must compile, in both module formats, and a copy that
// calls an unconfigured member without `@ts-expect-error`, which must not.
const consumer = (
  expectError,
) => `import { createModule, createSystem, t } from "@directive-run/core";
import { history } from "@directive-run/core/history";
import { source } from "@directive-run/core/source";

const counter = createModule("counter", {
  schema: { facts: { n: t.number() }, derivations: {}, events: { bump: {} }, requirements: {} },
  init: (facts) => { facts.n = 0; },
  events: { bump: (facts) => { facts.n += 1; } },
});
const withHistory = createSystem({ module: counter, history: history({ maxSnapshots: 5 }) });
withHistory.history.goBack(1);
const n: number = withHistory.facts.n;
const plain = createSystem({ module: counter });
${expectError ? "// @ts-expect-error history() was not passed to createSystem\n" : ""}plain.history.goBack(1);
const feed = source({ attach: () => () => {} });
export { feed, n };
`;

function checkTypes(dir) {
  const tsc = join(repoRoot, "node_modules/.bin/tsc");
  const compilerOptions = {
    module: "nodenext",
    moduleResolution: "nodenext",
    target: "es2022",
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    types: [],
  };
  writeFileSync(join(dir, "consumer.mts"), consumer(true));
  writeFileSync(join(dir, "consumer.cts"), consumer(true));
  writeFileSync(join(dir, "negative.mts"), consumer(false));
  const configs = {
    "tsconfig.json": ["consumer.mts", "consumer.cts"],
    "tsconfig.negative.json": ["negative.mts"],
  };
  const results = {};
  for (const [config, files] of Object.entries(configs)) {
    writeFileSync(
      join(dir, config),
      JSON.stringify({ compilerOptions, files }, null, 2),
    );
    try {
      execFileSync(tsc, ["-p", config], { cwd: dir, encoding: "utf8" });
      results[config] = { code: 0, out: "" };
    } catch (error) {
      results[config] = {
        code: error.status ?? 1,
        out: `${error.stdout ?? ""}${error.stderr ?? ""}`,
      };
    }
  }
  const ok = results["tsconfig.json"];
  const bad = results["tsconfig.negative.json"];
  if (ok.code !== 0) {
    fail(`types: the consumer does not compile:\n${ok.out.trim()}`);
  }
  const named =
    bad.out.includes("TS2684") &&
    bad.out.includes("@directive-run/core/history");
  if (bad.code === 0 || !named) {
    fail(
      `types: calling an unconfigured history member gave tsc exit ${bad.code}${named ? "" : ", not a TS2684 naming the import"}:\n${bad.out.trim()}`,
    );
  }
  console.log(
    `${ok.code === 0 ? "✓" : "✗"} types: .mts and .cts consumers compile (tsc exit ${ok.code})\n${bad.code !== 0 && named ? "✓" : "✗"} types: unconfigured history call is TS2684 naming the import (tsc exit ${bad.code})`,
  );
}

try {
  writeFileSync(
    join(dir, "package.json"),
    '{ "name": "alpha-smoke", "version": "0.0.0", "private": true }\n',
  );
  execFileSync(
    "npm",
    ["install", tarball, "--no-audit", "--no-fund", "--ignore-scripts"],
    { cwd: dir, stdio: "pipe" },
  );
  const installed = join(dir, "node_modules/@directive-run/core");
  const manifest = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8"),
  );
  console.log(`installed ${manifest.name}@${manifest.version} from ${tarball}`);
  if (manifest.name !== release.name || manifest.version !== release.version) {
    fail(
      `installed ${manifest.name}@${manifest.version}, wanted ${release.tag}`,
    );
  }

  const served = Object.keys(manifest.exports).sort();
  if (JSON.stringify(served) !== JSON.stringify(subpaths)) {
    fail(
      `exports serves ${served.join(" ")}; wanted 1.35's plus the features: ${subpaths.join(" ")}`,
    );
  }

  // One probe per module system; it prints what each subpath resolved to,
  // what it exports and what its functions throw.
  const probeBody = (load, where) => `
const subpaths = ${JSON.stringify(subpaths)};
const stubs = new Set(${JSON.stringify(STUBS)});
const out = {};
for (const subpath of subpaths) {
  const spec = "@directive-run/core" + subpath.slice(1);
  try {
    const m = ${load};
    const thrown = {};
    if (stubs.has(subpath)) {
      for (const [name, value] of Object.entries(m)) {
        if (typeof value !== "function") { thrown[name] = "not a function"; continue; }
        try { value(); thrown[name] = "returned"; } catch (e) { thrown[name] = e?.code ?? String(e); }
      }
    }
    out[subpath] = { file: ${where}, names: Object.keys(m).sort(), thrown };
  } catch (e) {
    out[subpath] = { error: String(e?.stack ?? e) };
  }
}
console.log(JSON.stringify(out));
`;
  writeFileSync(
    join(dir, "probe.mjs"),
    probeBody("await import(spec)", "import.meta.resolve(spec)"),
  );
  writeFileSync(
    join(dir, "probe.cjs"),
    `(async () => {${probeBody("require(spec)", "require.resolve(spec)")}})();`,
  );

  const rows = [];
  for (const condition of ["default", "development", "production"]) {
    for (const [system, probe, ext] of [
      ["import", "probe.mjs", ".js"],
      ["require", "probe.cjs", ".cjs"],
    ]) {
      const flags =
        condition === "default" ? [] : [`--conditions=${condition}`];
      const result = JSON.parse(
        execFileSync("node", [...flags, probe], {
          cwd: dir,
          encoding: "utf8",
        }),
      );
      for (const subpath of subpaths) {
        const label = `${system} ${condition} ${subpath}`;
        const got = result[subpath];
        if (got.error) {
          fail(`${label}: ${got.error}`);
          rows.push(`✗ ${label}`);
          continue;
        }
        const file = got.file.replace(/^file:\/\//, "");
        const build = file.includes("/dist/development/")
          ? "development"
          : file.includes("/dist/production/")
            ? "production"
            : "default";
        const problems = [];
        if (!file.endsWith(ext)) {
          problems.push(`resolved to ${file}, not a ${ext} file`);
        }
        if (build !== condition) {
          problems.push(`resolved to the ${build} build`);
        }
        const want = expected[subpath];
        const extra = got.names.filter((name) => !want.includes(name));
        const absent = want.filter((name) => !got.names.includes(name));
        if (extra.length > 0) {
          problems.push(
            `exports names neither 1.35 nor 2.0's additions have: ${extra.join(" ")}`,
          );
        }
        if (absent.length > 0 && !PARTIAL.has(subpath)) {
          problems.push(`missing 1.35 exports: ${absent.join(" ")}`);
        }
        if (absent.length > 0) {
          notBuilt[subpath] = absent;
        }
        for (const [name, code] of Object.entries(got.thrown)) {
          if (code !== "E_FEATURE_MISSING") {
            problems.push(`${name}() gave ${code}, not E_FEATURE_MISSING`);
          }
        }
        const stubNote = STUBS.includes(subpath)
          ? `, ${Object.keys(got.thrown).length} throw E_FEATURE_MISSING`
          : "";
        for (const problem of problems) {
          fail(`${label}: ${problem}`);
        }
        const partNote = absent.length
          ? ` (${absent.length} of 1.35's ${want.length} not built)`
          : "";
        rows.push(
          `${problems.length ? "✗" : "✓"} ${label.padEnd(36)} ${got.names.length} names${partNote}${stubNote} -> ${file.split("/@directive-run/core/")[1]}`,
        );
      }
    }
  }
  console.log(rows.join("\n"));
  for (const [subpath, names] of Object.entries(notBuilt)) {
    console.log(
      `not built in ${subpath} (${names.length}): ${names.join(" ")}`,
    );
  }

  if (release.stage !== "alpha") {
    checkFeatures(dir);
    checkTypes(dir);
  }

  // publint, strict, on exactly the files the tarball installed.
  const requireRoot = createRequire(join(repoRoot, "package.json"));
  const { publint } = await import(requireRoot.resolve("publint"));
  const { formatMessage } = await import(requireRoot.resolve("publint/utils"));
  const { messages } = await publint({
    pkgDir: installed,
    strict: true,
    pack: false,
  });
  for (const m of messages) {
    console.log(`publint ${m.type} ${m.code}: ${formatMessage(m, manifest)}`);
    fail(`publint ${m.type} ${m.code}`);
  }
  console.log(`publint (strict): ${messages.length} messages`);

  try {
    const attw = execFileSync(
      join(repoRoot, "node_modules/.bin/attw"),
      [tarball, "--profile", "node16", "--format", "ascii"],
      { cwd: repoRoot, encoding: "utf8" },
    );
    console.log(`attw (node16):\n${attw.trim()}`);
  } catch (error) {
    console.log(
      `attw (node16) failed:\n${error.stdout ?? ""}${error.stderr ?? ""}`,
    );
    fail("attw found problems");
  }
} finally {
  if (args.includes("--keep")) {
    console.log(`kept ${dir}`);
  } else {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (failures.length > 0) {
  console.error(
    `\nSMOKE FAILED (${failures.length}):\n  ${failures.join("\n  ")}`,
  );
  process.exit(1);
}
console.log("\nSMOKE OK");
