// Install smoke for the CLI tarball from pack-cli.mjs (RELEASING.md, "beta.0
// as a tarball").
//
// In an empty scratch directory: `npm install <tarball>` (its dependencies
// come from npm), then through the installed `directive` bin:
// - `--version` prints the tarball's version;
// - `migrate 2 --help` exits 0 and prints the command's usage;
// - on a five-line 1.35 sample (`history: { ... }`), `migrate 2 --check`
//   exits 1 and names the file, `migrate 2` exits 0 and rewrites it to
//   `history: history({ ... })` imported from "@directive-run/core/history",
//   and a second `migrate 2 --check` exits 0 ("no changes needed").
//
// Usage: pnpm --filter @directive-run/core-next smoke:cli <tarball> [--version <v>] [--keep]
//   --version   the version the tarball must hold (default 2.0.0-beta.0)
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { positionals, releaseOf } from "./release.mjs";

const args = process.argv.slice(2);
const [tarballArg] = positionals(args, ["--version"]);
if (!tarballArg) {
  console.error("usage: smoke:cli <tarball> [--version <v>] [--keep]");
  process.exit(2);
}
const tarball = resolve(process.env.INIT_CWD ?? process.cwd(), tarballArg);
const release = releaseOf(args, {
  name: "@directive-run/cli",
  fallback: "2.0.0-beta.0",
});

// A 1.35 app in five lines: `history:` takes an options object.
const SAMPLE = `import { createModule, createSystem, t } from "@directive-run/core";

const counter = createModule("counter", { schema: { facts: { n: t.number() } }, init: (facts) => { facts.n = 0; } });
export const system = createSystem({ module: counter, history: { maxSnapshots: 10 } });
system.start();
`;

const dir = mkdtempSync(
  join(tmpdir(), `directive-cli-${release.stage}-smoke-`),
);
const failures = [];
const step = (label, ok, detail) => {
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? `: ${detail}` : ""}`);
  if (!ok) {
    failures.push(label);
  }
};
// Runs a command in the scratch directory; never throws.
const run = (cmd, cmdArgs) => {
  const result = spawnSync(cmd, cmdArgs, { cwd: dir, encoding: "utf8" });

  return {
    code: result.status ?? 1,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
};

try {
  writeFileSync(
    join(dir, "package.json"),
    '{ "name": "cli-smoke", "version": "0.0.0", "private": true }\n',
  );
  const install = run("npm", [
    "install",
    tarball,
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
  ]);
  if (install.code !== 0) {
    step("npm install", false, `exit ${install.code}\n${install.out}`);
    throw new Error("install failed");
  }
  const manifest = JSON.parse(
    readFileSync(
      join(dir, "node_modules/@directive-run/cli/package.json"),
      "utf8",
    ),
  );
  step(
    "npm install",
    manifest.name === release.name && manifest.version === release.version,
    `${manifest.name}@${manifest.version} from ${tarball}`,
  );

  const bin = join(dir, "node_modules/.bin/directive");
  const version = run(bin, ["--version"]);
  step(
    "directive --version",
    version.code === 0 && version.out.trim() === release.version,
    `exit ${version.code}, prints ${version.out.trim()}`,
  );

  const help = run(bin, ["migrate", "2", "--help"]);
  step(
    "directive migrate 2 --help",
    help.code === 0 && help.out.includes("Usage: directive migrate 2"),
    `exit ${help.code}`,
  );

  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/app.ts"), SAMPLE);
  writeFileSync(
    join(dir, "tsconfig.json"),
    '{ "compilerOptions": { "strict": true, "module": "esnext", "moduleResolution": "bundler" }, "include": ["src"] }\n',
  );

  const before = run(bin, ["migrate", "2", "--check"]);
  step(
    "migrate 2 --check on the 1.35 sample",
    before.code === 1 && before.out.includes("src/app.ts"),
    `exit ${before.code} (1: needs migration)`,
  );

  const write = run(bin, ["migrate", "2"]);
  const after = readFileSync(join(dir, "src/app.ts"), "utf8");
  step(
    "migrate 2",
    write.code === 0 &&
      after.includes("history: history({ maxSnapshots: 10 })") &&
      after.includes('from "@directive-run/core/history"'),
    `exit ${write.code}, ${write.out.trim().split("\n").at(-1)}`,
  );

  const again = run(bin, ["migrate", "2", "--check"]);
  step(
    "migrate 2 --check after",
    again.code === 0 && again.out.includes("no changes needed"),
    `exit ${again.code}`,
  );
  if (failures.length > 0) {
    console.log(`migrated sample:\n${after}`);
  }
} catch (error) {
  failures.push(String(error?.message ?? error));
} finally {
  if (args.includes("--keep")) {
    console.log(`kept ${dir}`);
  } else {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (failures.length > 0) {
  console.error(
    `\nCLI SMOKE FAILED (${failures.length}):\n  ${failures.join("\n  ")}`,
  );
  process.exit(1);
}
console.log("\nCLI SMOKE OK");
