// Packs packages/cli as `@directive-run/cli@<version>` (default 2.0.0-beta.0):
// the CLI with `directive migrate 2`, the 1.35 to 2.0 codemod, as a tarball
// beside core's 2.0 one (RELEASING.md, "beta.0 as a tarball").
//
// npm's @directive-run/cli 1.36.0 has no `migrate 2`, so this tarball is on
// the 2.x line, never 1.36.x. As pack.mjs does for core: it builds the CLI,
// copies dist/ into a staging directory outside the repo with a package.json
// re-versioned for the release, and runs `npm pack` there. Each `workspace:`
// dependency becomes the range `pnpm publish` would write (the workspace
// package's own version), which must already be on npm; scripts and
// devDependencies are dropped. Nothing in the repo changes.
//
// The CLI's build reads @directive-run/knowledge and @directive-run/scaffold
// from their dist/ folders: build those first on a fresh clone.
//
// Usage: pnpm --filter @directive-run/core-next pack:cli [--version <v>] [--out <dir>] [--no-build]
//   --version   the version to pack (default 2.0.0-beta.0; must be 2.x)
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

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const cliDir = join(repoRoot, "packages/cli");

const args = process.argv.slice(2);
const release = releaseOf(args, {
  name: "@directive-run/cli",
  fallback: "2.0.0-beta.0",
});
const outDir = resolve(
  process.env.INIT_CWD ?? process.cwd(),
  option(args, "--out") ?? join(tmpdir(), `directive-${release.stage}`),
);

const source = JSON.parse(readFileSync(join(cliDir, "package.json"), "utf8"));
const workspaceVersion = (name) => {
  const dir = join(repoRoot, "packages", name.replace("@directive-run/", ""));
  if (!existsSync(join(dir, "dist"))) {
    console.error(
      `pack:cli: ${name} is not built (pnpm --filter ${name} build)`,
    );
    process.exit(1);
  }

  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
};
// What `pnpm publish` writes for a workspace range: `workspace:*` is the
// exact version, `workspace:^` and `workspace:~` keep their operator.
const dependencies = Object.fromEntries(
  Object.entries(source.dependencies).map(([name, range]) => {
    if (!range.startsWith("workspace:")) {
      return [name, range];
    }
    const version = workspaceVersion(name);
    const operator = range.slice("workspace:".length);

    return [name, operator === "*" ? version : `${operator}${version}`];
  }),
);

if (!args.includes("--no-build")) {
  execFileSync("pnpm", ["run", "build"], { cwd: cliDir, stdio: "inherit" });
}
const cliJs = join(cliDir, "dist/cli.js");
if (
  !existsSync(cliJs) ||
  !readFileSync(cliJs, "utf8").includes("directive migrate 2")
) {
  console.error(`pack:cli: ${cliJs} is missing or has no \`migrate 2\``);
  process.exit(1);
}

// Each workspace dependency's version must be on npm, or the tarball
// installs nowhere.
for (const [name, range] of Object.entries(dependencies)) {
  if (source.dependencies[name].startsWith("workspace:")) {
    try {
      execFileSync("npm", ["view", `${name}@${range}`, "version"], {
        stdio: "pipe",
      });
    } catch {
      console.error(`pack:cli: ${name}@${range} is not on npm`);
      process.exit(1);
    }
  }
}

const {
  scripts: _scripts,
  devDependencies: _dev,
  publishConfig: _publishConfig,
  ...kept
} = source;
const manifest = {
  ...kept,
  version: release.version,
  description: `${source.description} Directive ${release.line} ${release.stage}: adds \`directive migrate 2\`, the 1.35 to ${release.line} codemod. A tarball for early testing; not on npm.`,
  dependencies,
  // npm adds LICENSE and README by itself; the Apache text has to be listed.
  files: [...kept.files, "LICENSE-APACHE"],
};

const stage = mkdtempSync(join(tmpdir(), `directive-cli-${release.stage}-`));
try {
  cpSync(join(cliDir, "dist"), join(stage, "dist"), { recursive: true });
  writeFileSync(
    join(stage, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  copyFileSync(join(cliDir, "README.md"), join(stage, "README.md"));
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
      `pack:cli: expected ${release.tarball}, npm wrote ${packed.filename}`,
    );
    process.exit(1);
  }
  console.log(
    [
      `packed ${join(outDir, packed.filename)}`,
      `  dependencies ${JSON.stringify(dependencies)}`,
      `  ${packed.entryCount} files, ${packed.size} B packed, ${packed.unpackedSize} B unpacked`,
      `  shasum ${packed.shasum}`,
      `  integrity ${packed.integrity}`,
    ].join("\n"),
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
