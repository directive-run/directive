// Tests for .github/scripts/release-publish.mjs, the publish decision in
// release.yml. Run: node --test scripts/__tests__/release-publish.test.mjs
//
// The script runs as a child process against a temporary tree, with stub `npm`
// and `pnpm` first on PATH: the stub npm answers `npm view` with a chosen
// latest, and the stub pnpm records the arguments it was given. Nothing here
// reaches the registry or publishes.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  V1_TAG,
  compare,
  decide,
  expectedLatest,
} from "../../.github/scripts/release-publish.mjs";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../.github/scripts/release-publish.mjs",
);

const tmp = mkdtempSync(join(tmpdir(), "release-publish-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const bin = join(tmp, "bin");
mkdirSync(bin);
const stub = (name, body) => {
  const file = join(bin, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};
stub(
  "npm",
  `if [ "$1" = "--version" ]; then echo "$STUB_NPM_VERSION"; exit 0; fi
echo "npm $*" >> "$STUB_CALLS"
[ "$STUB_NPM_FAIL" = 1 ] && exit 1
echo "$STUB_NPM_LATEST"`,
);
stub(
  "pnpm",
  `echo "pnpm $*" >> "$STUB_CALLS"
exit "\${STUB_PNPM_EXIT:-0}"`,
);

let n = 0;
/** A tree whose packages/ holds `pkgs` ({ dir: { name, version, private? } }). */
function tree(pkgs) {
  const root = join(tmp, `tree-${n++}`);
  for (const [dir, pkg] of Object.entries(pkgs)) {
    mkdirSync(join(root, "packages", dir), { recursive: true });
    writeFileSync(
      join(root, "packages", dir, "package.json"),
      JSON.stringify(pkg),
    );
  }
  return root;
}
const coreTree = (version) =>
  tree({ core: { name: "@directive-run/core", version } });

/** Run the script; returns { status, out, calls } where calls are the stubbed commands. */
function run({
  branch,
  core,
  latest,
  allow,
  npmFail,
  pnpmExit,
  root,
  args = [],
  npmVersion = "11.21.3",
  oidc = true,
  tokens = {},
}) {
  const cwd = root ?? coreTree(core);
  const calls = join(cwd, "calls.log");
  writeFileSync(calls, "");
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    GITHUB_REF_NAME: branch ?? "",
    STUB_CALLS: calls,
    STUB_NPM_LATEST: latest ?? "",
    STUB_NPM_FAIL: npmFail ? "1" : "0",
    STUB_PNPM_EXIT: String(pnpmExit ?? 0),
    STUB_NPM_VERSION: npmVersion,
    ...tokens,
  };
  if (oidc) {
    env.ACTIONS_ID_TOKEN_REQUEST_URL = "https://example.invalid/oidc";
    env.ACTIONS_ID_TOKEN_REQUEST_TOKEN = "stub";
  }
  if (allow !== undefined) {
    env.ALLOW_MAJOR_PUBLISH = allow;
  }
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    env,
    encoding: "utf8",
  });
  const log = readFileSync(calls, "utf8").trim();
  return {
    status: r.status,
    out: r.stdout + r.stderr,
    calls: log ? log.split("\n") : [],
    published: log.split("\n").filter((l) => l.startsWith("pnpm ")),
  };
}

describe("main", () => {
  it("tree 2.0.0, latest 1.36.0, ALLOW_MAJOR_PUBLISH unset: refuses, publishes nothing", () => {
    const r = run({ branch: "main", core: "2.0.0", latest: "1.36.0" });
    assert.equal(r.status, 1);
    assert.match(r.out, /::error title=Major publish needs the owner's go::/);
    assert.match(r.out, /ALLOW_MAJOR_PUBLISH to 2/);
    assert.deepEqual(r.published, []);
  });

  it("tree 2.0.0, latest 1.36.0, ALLOW_MAJOR_PUBLISH=2: plain publish", () => {
    const r = run({
      branch: "main",
      core: "2.0.0",
      latest: "1.36.0",
      allow: "2",
    });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.published, ["pnpm changeset publish"]);
  });

  it("tree 2.0.0, ALLOW_MAJOR_PUBLISH set to another major or empty: refuses", () => {
    for (const allow of ["3", "1", "", "true"]) {
      const r = run({ branch: "main", core: "2.0.0", latest: "1.36.0", allow });
      assert.equal(r.status, 1, `allow=${allow}`);
      assert.deepEqual(r.published, [], `allow=${allow}`);
    }
  });

  it("same major as latest: plain publish (1.x today, 2.x after 2.0.0)", () => {
    for (const [core, latest] of [
      ["1.36.1", "1.36.0"],
      ["1.36.0", "1.36.0"],
      ["2.0.1", "2.0.0"],
    ]) {
      const r = run({ branch: "main", core, latest });
      assert.equal(r.status, 0, `${core} over ${latest}: ${r.out}`);
      assert.deepEqual(r.published, ["pnpm changeset publish"]);
    }
  });

  it("a 2.0.0 prerelease over latest 1.x is a new major too", () => {
    const r = run({ branch: "main", core: "2.0.0-rc.0", latest: "1.36.0" });
    assert.equal(r.status, 1);
    assert.deepEqual(r.published, []);
  });

  it("tree 1.x while latest is 2.x: refuses (latest would move back a major)", () => {
    const r = run({ branch: "main", core: "1.36.1", latest: "2.0.0" });
    assert.equal(r.status, 1);
    assert.match(r.out, /::error title=Older major on main::/);
    assert.deepEqual(r.published, []);
  });
});

describe("release/1.x", () => {
  it("latest 2.0.0: publishes under the non-latest tag", () => {
    const r = run({ branch: "release/1.x", core: "1.36.1", latest: "2.0.0" });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.published, [`pnpm changeset publish --tag ${V1_TAG}`]);
  });

  it("latest 1.36.0: plain publish", () => {
    const r = run({ branch: "release/1.x", core: "1.36.1", latest: "1.36.0" });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.published, ["pnpm changeset publish"]);
  });

  it("tree older than a 1.x latest: non-latest tag, so latest never moves back", () => {
    const r = run({ branch: "release/1.x", core: "1.35.2", latest: "1.36.0" });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.published, [`pnpm changeset publish --tag ${V1_TAG}`]);
  });

  it("core 2.x on release/1.x: refuses, even with ALLOW_MAJOR_PUBLISH", () => {
    for (const latest of ["1.36.0", "2.0.0"]) {
      const r = run({
        branch: "release/1.x",
        core: "2.0.0",
        latest,
        allow: "2",
      });
      assert.equal(r.status, 1);
      assert.match(r.out, /::error title=Not a 1.x tree::/);
      assert.deepEqual(r.published, []);
    }
  });
});

describe("fails closed", () => {
  it("npm latest unreadable: refuses on main and release/1.x", () => {
    for (const branch of ["main", "release/1.x"]) {
      const r = run({ branch, core: "1.36.1", npmFail: true });
      assert.equal(r.status, 1, branch);
      assert.match(r.out, /::error title=npm latest unknown::/);
      assert.deepEqual(r.published, []);
    }
  });

  it("a branch it does not know: refuses", () => {
    const r = run({ branch: "feature/x", core: "1.36.1", latest: "1.36.0" });
    assert.equal(r.status, 1);
    assert.deepEqual(r.published, []);
  });

  it("no public @directive-run/core in the tree: refuses", () => {
    const root = tree({
      core: { name: "@directive-run/core", version: "1.36.0", private: true },
    });
    const r = run({ branch: "main", latest: "1.36.0", root });
    assert.equal(r.status, 1);
    assert.deepEqual(r.calls, []);
  });

  it("the publish command's exit code is the script's", () => {
    const r = run({
      branch: "main",
      core: "1.36.1",
      latest: "1.36.0",
      pnpmExit: 3,
    });
    assert.equal(r.status, 3);
  });
});

describe("unchanged behaviour", () => {
  it("next: --tag next, without asking npm", () => {
    const r = run({ branch: "next", core: "2.0.0-alpha.1" });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.calls, ["pnpm changeset publish --tag next"]);
  });
});

describe("core is found by package name, not directory", () => {
  // After the 2.0 name swap, packages/core is the private 1.x copy and another
  // directory carries the name @directive-run/core.
  const root = tree({
    core: { name: "@directive-run/core-v1", version: "1.36.0", private: true },
    "core-next": { name: "@directive-run/core", version: "2.0.0" },
  });

  it("gates on the named package's version", () => {
    const r = run({ branch: "main", latest: "1.36.0", root });
    assert.equal(r.status, 1);
    assert.deepEqual(r.published, []);
  });

  it("core-version and core-dir print it", () => {
    assert.equal(run({ root, args: ["core-version"] }).out.trim(), "2.0.0");
    assert.equal(
      run({ root, args: ["core-dir"] }).out.trim(),
      "packages/core-next",
    );
  });
});

describe("expected-latest (release/1.x post-publish check)", () => {
  const cases = [
    [
      "1.36.0",
      "1.36.1",
      "1.36.1",
      "1.x latest, newer core published: latest moves",
    ],
    ["1.36.0", "", "1.36.0", "core not published: unchanged"],
    ["1.36.0", "1.35.2", "1.36.0", "older core published: unchanged"],
    ["2.0.0", "1.36.1", "2.0.0", "latest is 2.x: unchanged"],
  ];
  for (const [before, published, want, label] of cases) {
    it(label, () => {
      assert.equal(expectedLatest(before, published), want);
      const r = run({
        root: coreTree("1.36.1"),
        args: ["expected-latest", before, published],
      });
      assert.equal(r.status, 0);
      assert.equal(r.out.trim(), want);
    });
  }

  it("unknown latest before the run: fails", () => {
    const r = run({
      root: coreTree("1.36.1"),
      args: ["expected-latest", "", "1.36.1"],
    });
    assert.equal(r.status, 1);
  });

  it("agrees with decide: latest moves exactly when decide publishes plainly", () => {
    for (const [core, before] of [
      ["1.36.1", "1.36.0"],
      ["1.35.2", "1.36.0"],
      ["1.36.1", "2.0.0"],
    ]) {
      const d = decide({
        branch: "release/1.x",
        coreVersion: core,
        latest: before,
      });
      const plain = !d.args.includes("--tag");
      assert.equal(
        expectedLatest(before, core) === core,
        plain,
        `${core} over ${before}`,
      );
    }
  });
});

describe("the 1.x dist-tag is one npm accepts", () => {
  // npm refuses a dist-tag that is a valid semver range ("Tag name must not be a
  // valid SemVer range"), using its own copy of semver. Ask that copy.
  const npmSemver = join(
    dirname(process.execPath),
    "..",
    "lib",
    "node_modules",
    "npm",
    "node_modules",
    "semver",
  );

  it(`${V1_TAG} is not a semver range, and "v1" (the rejected idea) is`, () => {
    assert.ok(existsSync(npmSemver), `npm's semver not found at ${npmSemver}`);
    const semver = createRequire(import.meta.url)(npmSemver);
    assert.equal(semver.validRange(V1_TAG), null);
    assert.notEqual(semver.validRange("v1"), null);
    assert.notEqual(V1_TAG, "latest");
  });
});

describe("compare", () => {
  it("orders by semver precedence", () => {
    const ordered = [
      "1.9.9",
      "1.36.0",
      "1.36.1",
      "2.0.0-alpha.1",
      "2.0.0-alpha.10",
      "2.0.0-beta.0",
      "2.0.0",
    ];
    for (let i = 0; i < ordered.length - 1; i++) {
      assert.ok(
        compare(ordered[i], ordered[i + 1]) < 0,
        `${ordered[i]} < ${ordered[i + 1]}`,
      );
      assert.ok(compare(ordered[i + 1], ordered[i]) > 0);
    }
    assert.equal(compare("1.36.0", "1.36.0"), 0);
  });
});

describe("publish credentials (Trusted Publishing only)", () => {
  const ok = { branch: "main", core: "1.36.1", latest: "1.36.0" };

  it("npm 11.21.3, OIDC variables, no token: publishes", () => {
    const r = run(ok);
    assert.equal(r.status, 0, r.out);
    assert.match(
      r.out,
      /::notice title=Publish credentials::npm 11\.21\.3, OIDC only/,
    );
    assert.equal(r.published.length, 1);
  });

  it("setup-node's placeholder NODE_AUTH_TOKEN is not a credential", () => {
    const r = run({
      ...ok,
      tokens: { NODE_AUTH_TOKEN: "XXXXX-XXXXX-XXXXX-XXXXX" },
    });
    assert.equal(r.status, 0, r.out);
    assert.equal(r.published.length, 1);
  });

  for (const npmVersion of ["10.9.2", "11.5.0", "", "garbage"]) {
    it(`npm "${npmVersion}": refuses, publishes nothing`, () => {
      const r = run({ ...ok, npmVersion });
      assert.equal(r.status, 1);
      assert.match(r.out, /::error title=npm cannot publish by OIDC::/);
      assert.deepEqual(r.published, []);
    });
  }

  it("npm exactly 11.5.1: publishes", () => {
    const r = run({ ...ok, npmVersion: "11.5.1" });
    assert.equal(r.status, 0, r.out);
  });

  it("no OIDC variables (id-token: write missing): refuses, publishes nothing", () => {
    const r = run({ ...ok, oidc: false });
    assert.equal(r.status, 1);
    assert.match(r.out, /::error title=No OIDC token available::/);
    assert.deepEqual(r.published, []);
  });

  for (const tokens of [
    { NPM_TOKEN: "npm_stub" },
    { NODE_AUTH_TOKEN: "npm_stub" },
  ]) {
    it(`${Object.keys(tokens)[0]} set: refuses, publishes nothing`, () => {
      const r = run({ ...ok, tokens });
      assert.equal(r.status, 1);
      assert.match(r.out, /::error title=npm token in the publish step::/);
      assert.doesNotMatch(r.out, /npm_stub/);
      assert.deepEqual(r.published, []);
    });
  }

  it("a refused publish decision is reported before credentials are checked", () => {
    const r = run({
      branch: "main",
      core: "2.0.0",
      latest: "1.36.0",
      oidc: false,
    });
    assert.match(r.out, /::error title=Major publish needs the owner's go::/);
    assert.doesNotMatch(r.out, /No OIDC token available/);
  });
});
