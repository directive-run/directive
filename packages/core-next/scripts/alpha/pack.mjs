// Packs core-next as `@directive-run/core@<version>`, a tarball for a 2.0
// prerelease (RELEASING.md, "alpha.0 as a tarball" and "beta.0 as a
// tarball"). The version defaults to 2.0.0-alpha.0, which packs byte for
// byte as it did before `--version` existed.
//
// It builds core-next, copies dist/ into a staging directory outside the repo
// with a package.json renamed and versioned for the release (not private, with
// a README, repository, licenses and engines), and runs `npm pack` there. The
// README is README.md for an alpha and README.<prerelease id>.md otherwise,
// with its sample version replaced by the one packed. There
// is no swap commit: nothing in the repo changes, and packages/core, the
// changesets config, release.yml and every branch are left alone.
//
// Usage: pnpm --filter @directive-run/core-next pack:alpha [--version <v>] [--out <dir>] [--no-build]
//   --version   the version to pack (default 2.0.0-alpha.0), e.g. 2.0.0-beta.0
//   --out       where the tarball goes (default: <tmpdir>/directive-<prerelease id>);
//               a relative path is read from where pnpm was run
//   --no-build  pack the dist/ already built
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { option, releaseOf } from "./release.mjs";

const pkgDir = fileURLToPath(new URL("../..", import.meta.url));
const repoRoot = join(pkgDir, "../..");

const args = process.argv.slice(2);
const release = releaseOf(args, {
  name: "@directive-run/core",
  fallback: "2.0.0-alpha.0",
});
const outDir = resolve(
  process.env.INIT_CWD ?? process.cwd(),
  option(args, "--out") ?? join(tmpdir(), `directive-${release.stage}`),
);
// The README for this stage, and the version its text was written with.
const [readmeFile, readmeVersion] =
  release.stage === "alpha"
    ? ["README.md", "2.0.0-alpha.0"]
    : [`README.${release.stage}.md`, `2.0.0-${release.stage}.0`];
const readmePath = fileURLToPath(new URL(readmeFile, import.meta.url));
if (!existsSync(readmePath)) {
  console.error(
    `pack:alpha: no ${readmeFile} next to this script for ${release.version}`,
  );
  process.exit(2);
}

if (!args.includes("--no-build")) {
  execFileSync("pnpm", ["run", "build"], { cwd: pkgDir, stdio: "inherit" });
}

const source = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
// Read only: 1.x's public metadata, so 2.0 points at the same places.
const v1 = JSON.parse(
  readFileSync(join(repoRoot, "packages/core/package.json"), "utf8"),
);

// Every file the exports map names must have been built.
const targets = [];
const collect = (value) => {
  if (typeof value === "string") {
    targets.push(value);
  } else {
    for (const inner of Object.values(value)) {
      collect(inner);
    }
  }
};
collect(source.exports);
const missing = [source.main, source.types, ...targets].filter(
  (file) => !existsSync(join(pkgDir, file)),
);
if (missing.length > 0) {
  console.error(`pack:alpha: not built: ${missing.join(", ")}`);
  process.exit(1);
}

// The published manifest: core-next's, renamed. `imports` maps into src/,
// which does not ship (the build inlines it), and scripts and devDependencies
// are for this repo only.
const {
  private: _private,
  imports: _imports,
  scripts: _scripts,
  devDependencies: _dev,
  ...kept
} = source;
const manifest = {
  ...kept,
  name: release.name,
  version: release.version,
  description: `Directive ${release.line} ${release.stage}: the constraint-driven runtime for TypeScript, on the ${release.line} engine. A tarball for early testing; not on npm.`,
  repository: {
    type: "git",
    url: "git+https://github.com/directive-run/directive.git",
    directory: "packages/core-next",
  },
  homepage: v1.homepage,
  bugs: v1.bugs,
  keywords: v1.keywords,
  engines: v1.engines,
  // npm adds LICENSE and README by itself; the Apache text has to be listed.
  files: [...kept.files, "LICENSE-APACHE"],
};

const stage = mkdtempSync(join(tmpdir(), `directive-${release.stage}-stage-`));
try {
  cpSync(join(pkgDir, "dist"), join(stage, "dist"), { recursive: true });
  writeFileSync(
    join(stage, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  writeFileSync(
    join(stage, "README.md"),
    readFileSync(readmePath, "utf8").replaceAll(readmeVersion, release.version),
  );
  for (const license of ["LICENSE", "LICENSE-APACHE"]) {
    copyFileSync(join(repoRoot, license), join(stage, license));
  }

  mkdirSync(outDir, { recursive: true });
  const [packed] = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", outDir],
      { cwd: stage, encoding: "utf8" },
    ),
  );
  if (packed.filename !== release.tarball) {
    console.error(
      `pack:alpha: expected ${release.tarball}, npm wrote ${packed.filename}`,
    );
    process.exit(1);
  }
  console.log(
    [
      `packed ${join(outDir, packed.filename)}`,
      `  ${packed.entryCount} files, ${packed.size} B packed, ${packed.unpackedSize} B unpacked`,
      `  shasum ${packed.shasum}`,
      `  integrity ${packed.integrity}`,
    ].join("\n"),
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
