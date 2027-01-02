#!/usr/bin/env node
// The publish decision for release.yml, in one place.
//
// changesets/action runs this as its `publish:` command, and only when no
// changesets are pending, so nothing here can affect the Version Packages PR.
// It reads the branch, the version of the package named @directive-run/core in
// this tree and npm's current `latest`, then either runs
// `pnpm changeset publish` (with a dist-tag where one is needed) or refuses.
//
//   main         A core major above npm latest's major refuses unless the repo
//                variable ALLOW_MAJOR_PUBLISH equals that major. So merging the
//                Version Packages PR alone cannot publish 2.0.0: the owner sets
//                the variable first, and deletes it afterwards. A core major
//                below latest's refuses too (latest would move back a major).
//   release/1.x  Core must be 1.x. Publishes with the `v1-latest` dist-tag when
//                `latest` is already past 1.x, or when this tree is older than
//                `latest`, so `latest` never moves to an older version.
//                Otherwise publishes plainly and `latest` moves forward.
//   next         `--tag next`, as before. Unused since the no-beta decision.
//
// Other commands, used by release.yml's other steps:
//   core-version              prints the version of @directive-run/core in this tree
//   core-dir                  prints the directory that holds it (packages/<dir>)
//   expected-latest <before> <published>
//                             release/1.x only: prints what `latest` must be
//                             after a publish, given its value before the run
//                             and the core version just published ("" if none)
//
// Tests: scripts/__tests__/release-publish.test.mjs (stubs npm and pnpm).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const CORE = "@directive-run/core";
export const V1_TAG = "v1-latest";
export const V1_BRANCH = "release/1.x";

const SEMVER =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/** `{ major, minor, patch, pre }` or null when `v` is not a full version. */
export function parse(v) {
  const m = SEMVER.exec(String(v ?? "").trim());
  if (!m) {
    return null;
  }
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split(".") : [],
  };
}

/** Semver precedence: negative when a < b, 0 when equal, positive when a > b. */
export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) {
    throw new Error(`cannot compare "${a}" with "${b}"`);
  }
  for (const k of ["major", "minor", "patch"]) {
    if (x[k] !== y[k]) {
      return x[k] - y[k];
    }
  }
  // A version without a prerelease ranks above one with it.
  if (x.pre.length === 0 || y.pre.length === 0) {
    return y.pre.length - x.pre.length;
  }
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined || q === undefined) {
      return p === undefined ? -1 : 1;
    }
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn && Number(p) !== Number(q)) {
      return Number(p) - Number(q);
    }
    if (pn !== qn) {
      return pn ? -1 : 1;
    }
    if (p !== q) {
      return p < q ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Decide what to publish. Pure: every input is passed in.
 *
 * Returns `{ ok: true, args, note }` with the arguments for `pnpm`, or
 * `{ ok: false, title, error }`.
 */
export function decide({ branch, coreVersion, latest, allowMajor }) {
  const core = parse(coreVersion);
  if (!core) {
    return fail(
      "No core version",
      `Could not read a version for ${CORE} in this tree (got "${coreVersion ?? ""}").`,
    );
  }
  const publish = ["changeset", "publish"];

  if (branch === "next") {
    return {
      ok: true,
      args: [...publish, "--tag", "next"],
      note: "next: --tag next",
    };
  }

  const npmLatest = parse(latest);
  if (!npmLatest) {
    // Fail closed: without `latest` there is no way to tell a major jump or a
    // backwards move from an ordinary release.
    return fail(
      "npm latest unknown",
      `Could not read npm's latest for ${CORE} (got "${latest ?? ""}"). Nothing was published; re-run the workflow when the registry answers.`,
    );
  }

  if (branch === "main") {
    if (core.major < npmLatest.major) {
      return fail(
        "Older major on main",
        `This tree holds ${CORE}@${coreVersion} and npm latest is ${latest}. Publishing it from main would move latest back a major. 1.x ships from ${V1_BRANCH}.`,
      );
    }
    if (core.major > npmLatest.major) {
      const allowed = String(allowMajor ?? "").trim();
      if (allowed !== String(core.major)) {
        return fail(
          "Major publish needs the owner's go",
          `This would publish ${CORE}@${coreVersion} over npm latest ${latest}, a new major. Set the repository variable ALLOW_MAJOR_PUBLISH to ${core.major} (it is "${allowed}") and re-run this workflow. Delete the variable after the publish. See RELEASING.md, "Shipping 2.0.0".`,
        );
      }
      return {
        ok: true,
        args: publish,
        note: `main: major ${core.major} allowed by ALLOW_MAJOR_PUBLISH; latest moves from ${latest} to ${coreVersion}`,
      };
    }
    return {
      ok: true,
      args: publish,
      note: `main: ${coreVersion}, npm latest ${latest}`,
    };
  }

  if (branch === V1_BRANCH) {
    if (core.major !== 1) {
      return fail(
        "Not a 1.x tree",
        `${V1_BRANCH} holds ${CORE}@${coreVersion}. This branch publishes 1.x only.`,
      );
    }
    // Core is 1.x here, so a 2.x latest is always newer than this tree.
    if (compare(coreVersion, latest) < 0) {
      return {
        ok: true,
        args: [...publish, "--tag", V1_TAG],
        note:
          npmLatest.major > 1
            ? `${V1_BRANCH}: latest is ${latest}, so 1.x publishes under ${V1_TAG}`
            : `${V1_BRANCH}: ${coreVersion} is older than latest ${latest}, so it publishes under ${V1_TAG}`,
      };
    }
    return {
      ok: true,
      args: publish,
      note: `${V1_BRANCH}: latest is still 1.x (${latest}); plain publish`,
    };
  }

  return fail(
    "Unknown release branch",
    `release-publish does not publish from "${branch}".`,
  );
}

/**
 * release/1.x: what `latest` must be after the run. It moves only when it was
 * 1.x before and core was published at a newer version (the plain-publish case
 * of `decide`); otherwise it must not move.
 */
export function expectedLatest(before, published) {
  const b = parse(before);
  if (!b) {
    throw new Error(`npm latest before the run is unknown ("${before ?? ""}")`);
  }
  if (published && b.major === 1 && compare(published, before) > 0) {
    return published;
  }
  return before;
}

function fail(title, error) {
  return { ok: false, title, error };
}

/** `{ dir, version }` of the one public package named @directive-run/core. */
export function findCore(root) {
  const packages = join(root, "packages");
  const found = [];
  for (const dir of readdirSync(packages)) {
    const file = join(packages, dir, "package.json");
    if (!existsSync(file)) {
      continue;
    }
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (pkg.name === CORE && pkg.private !== true) {
      found.push({ dir: `packages/${dir}`, version: pkg.version });
    }
  }
  if (found.length !== 1) {
    throw new Error(
      `expected one public package named ${CORE} under packages/, found ${found.length}`,
    );
  }
  return found[0];
}

// Trusted Publishing (OIDC): npm trusts this workflow and issues a credential
// for one run, so the publish step carries no npm token at all. pnpm 9 hands
// the upload to the `npm` on PATH (`npm publish <tarball>`), so that npm is
// the one that must speak OIDC: 11.5.1 or newer (docs.npmjs.com/trusted-publishers).
export const MIN_OIDC_NPM = "11.5.1";
// actions/setup-node exports this placeholder when registry-url is set. It is
// not a credential; anything else in NODE_AUTH_TOKEN or NPM_TOKEN is.
export const SETUP_NODE_PLACEHOLDER = "XXXXX-XXXXX-XXXXX-XXXXX";

/**
 * Refuse to publish unless the upload can only authenticate by OIDC: an
 * OIDC-capable npm, GitHub's OIDC request variables present (`id-token:
 * write`), and no npm token in the environment for npm to fall back to. A
 * refusal publishes nothing, so a broken OIDC setup fails closed instead of
 * quietly using a long-lived token.
 */
export function publishAuth({ env, npmVersion }) {
  const v = parse(npmVersion);
  if (!v || compare(npmVersion, MIN_OIDC_NPM) < 0) {
    return fail(
      "npm cannot publish by OIDC",
      `npm on PATH is "${String(npmVersion ?? "").trim()}"; Trusted Publishing needs ${MIN_OIDC_NPM} or newer. Nothing was published.`,
    );
  }
  if (
    !env.ACTIONS_ID_TOKEN_REQUEST_URL ||
    !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  ) {
    return fail(
      "No OIDC token available",
      "GitHub's OIDC request variables are missing: the job needs `permissions: id-token: write` on a GitHub-hosted runner. Nothing was published.",
    );
  }
  for (const name of ["NPM_TOKEN", "NODE_AUTH_TOKEN"]) {
    const value = env[name];
    if (
      value &&
      !(name === "NODE_AUTH_TOKEN" && value === SETUP_NODE_PLACEHOLDER)
    ) {
      return fail(
        "npm token in the publish step",
        `${name} is set. Publishing uses Trusted Publishing only; remove the token from the publish step so npm cannot fall back to it. Nothing was published.`,
      );
    }
  }
  return { ok: true, note: `npm ${v.major}.${v.minor}.${v.patch}, OIDC only` };
}

function npmVersion() {
  const r = spawnSync("npm", ["--version"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

function npmLatest() {
  const r = spawnSync("npm", ["view", CORE, "dist-tags.latest"], {
    encoding: "utf8",
  });
  return r.status === 0 ? r.stdout.trim() : "";
}

function main(argv) {
  const [command, ...rest] = argv;
  const root = process.cwd();

  if (command === "core-version") {
    console.log(findCore(root).version);
    return 0;
  }
  if (command === "core-dir") {
    console.log(findCore(root).dir);
    return 0;
  }
  if (command === "expected-latest") {
    try {
      console.log(expectedLatest(rest[0], rest[1]));
    } catch (e) {
      // stderr: release.yml captures stdout into a variable.
      console.error(`::error title=Cannot check latest::${e.message}`);
      return 1;
    }
    return 0;
  }
  if (command !== undefined) {
    console.error(`unknown command "${command}"`);
    return 2;
  }

  const branch = process.env.GITHUB_REF_NAME ?? "";
  let coreVersion = "";
  try {
    coreVersion = findCore(root).version;
  } catch (e) {
    console.log(`::error title=No core package::${e.message}`);
    return 1;
  }
  const decision = decide({
    branch,
    coreVersion,
    latest: branch === "next" ? "" : npmLatest(),
    allowMajor: process.env.ALLOW_MAJOR_PUBLISH,
  });
  if (!decision.ok) {
    console.log(`::error title=${decision.title}::${decision.error}`);
    return 1;
  }
  console.log(`::notice title=Publish decision::${decision.note}`);
  const auth = publishAuth({ env: process.env, npmVersion: npmVersion() });
  if (!auth.ok) {
    console.log(`::error title=${auth.title}::${auth.error}`);
    return 1;
  }
  console.log(`::notice title=Publish credentials::${auth.note}`);
  // Inherited stdio: changesets/action reads the "New tag:" lines from this
  // process's output to know what was published.
  const r = spawnSync("pnpm", decision.args, { stdio: "inherit" });
  return r.status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2));
}
