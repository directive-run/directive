# Releasing

Directive publishes to npm from two branches, through changesets
(`.github/workflows/release.yml`):

| Branch        | What it holds                                              | npm dist-tag                                                   |
| ------------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| `main`        | The newest major: 1.x today, 2.x once the 2.0 split merges | `latest`                                                       |
| `release/1.x` | 1.x patches, once `main` holds 2.0                         | `latest` while `latest` is an older 1.x, otherwise `v1-latest` |

There is no beta and no prerelease line (owner, 2026-12-12). 2.0 ships as
2.0.0 stable from `main`. release.yml still has logic for a `next` branch; it
is unused and a follow-up removes it.

## How a release happens

1. A pull request lands with a changeset (`pnpm changeset`).
2. On the push, release.yml updates the "Version Packages" pull request,
   which bumps the versions and writes the changelogs.
3. Merging the Version Packages pull request is the publish button: with no
   changesets left, the next Release run publishes. Only the owner merges it.

## Safety checks in the pipeline

- **One script decides what to publish.** `.github/scripts/release-publish.mjs`
  is the `publish:` command of the changesets action. The action runs it only
  when no changesets are pending, so it never touches the Version Packages
  pull request. It reads the branch, the version of the package named
  `@directive-run/core` (found by name, so the 2.0 name swap cannot point it
  at the 1.x copy) and npm's `latest`, then runs `pnpm changeset publish` or
  refuses:
  - `main`: a core major above `latest`'s major is refused unless the
    repository variable `ALLOW_MAJOR_PUBLISH` equals that major. A core major
    below `latest`'s is refused, because `latest` would move back a major.
  - `release/1.x`: core must be 1.x. If `latest` is newer than the tree
    (always, once 2.x is out), it publishes with `--tag v1-latest`, so
    `latest` never moves to an older version. Otherwise a plain publish moves
    `latest` forward.
  - If npm does not answer with `latest`, it refuses and publishes nothing.
  - Tests: `scripts/__tests__/release-publish.test.mjs`, in CI. npm and pnpm
    are stubbed; the tests never reach the registry.
- **Why `v1-latest` and not `v1`.** npm refuses a dist-tag that is a valid
  semver range, and `v1` is one (it means any 1.x). The test checks the name
  with npm's own copy of semver.
- **Pre mode.** On `main` and `release/1.x`, release.yml fails if
  `.changeset/pre.json` is in pre mode.
- **Dist-tags after a publish.** On `main`, `latest` must become the core
  version just published. On `release/1.x`, `latest` must not move, except
  when it was 1.x before the run and core was published at a newer version;
  then it must become that version.
- **The API reference describes the tree being released.** The release job
  generates `api-reference.json` from its own tree, builds with
  `REQUIRE_API_REFERENCE=1` (a missing file stops the build), and fails if the
  regenerated `packages/knowledge/api-skeleton.md` differs from the committed
  one. The docs-artifacts job generates the reference the same way and
  attaches it to the release just published.
- **CI downloads no API reference.** With no `api-reference.json` on disk, the
  knowledge build keeps the committed `api-skeleton.md` and says so. So a pull
  request that changes exports must also regenerate the skeleton, or the
  release stops at the skeleton diff. To regenerate it from your tree:

  ```bash
  npm i -g @directive-run/toolkit@latest   # needs npm access to the private package
  pnpm --filter @directive-run/core build
  pnpm --filter @directive-run/ai build   # the skeleton lists ai's built exports too
  # @directive-run/core lives in packages/core-next; packages/core is the 1.x copy
  extract-api-docs --packages "$(node .github/scripts/release-publish.mjs core-dir),packages/ai" --out ../directive-docs/docs/generated
  REQUIRE_API_REFERENCE=1 pnpm --filter @directive-run/knowledge generate
  pnpm --filter @directive-run/claude-plugin build   # the skills embed the skeleton
  ```

- `fetch-api-reference.sh` is no longer used by CI or the release. It stays
  because core-next's `api-reference:alpha` script checks against it, and its
  test still runs in CI.

## The release needs the toolkit (owner)

Both release jobs install `@directive-run/toolkit`, a restricted npm package,
with `NPM_TOKEN`. Since 2026-11-21 npm answers 404 for it (the last green
Release run was on 2026-11-20; `NPM_TOKEN` was last set on 2026-09-01), so
every Release run has stopped at "Generate api-reference.json from this tree",
before the Version Packages pull request is updated and before any publish.
Nothing published, but the publish gate, the `release/1.x` path and the
docs-artifacts job have not run end to end since. To fix:

1. At <https://www.npmjs.com/> (signed in as an owner of `@directive-run`),
   open Access Tokens, Generate New Token, Granular Access Token. Packages
   and scopes: Read and write, scope `@directive-run` (the release reads the
   toolkit and publishes the packages with the same token).
2. Paste it as the `NPM_TOKEN` secret at
   <https://github.com/directive-run/directive/settings/secrets/actions>
   (Update on `NPM_TOKEN`).
3. Re-run the latest failed Release run on `main` from
   <https://github.com/directive-run/directive/actions/workflows/release.yml>.
   It passes the toolkit step. With changesets pending it only updates the
   Version Packages pull request; a run for a merged Version Packages pull
   request goes on to the publish gate.

Once trusted publishing is on `main`, `NPM_TOKEN` no longer publishes and the
toolkit is read with `NPM_READ_TOKEN` instead; see "Trusted publishing (from
January 2027)".

## Trusted publishing (from January 2027)

npm is ending direct publishing with granular tokens that bypass 2FA, which
is what `NPM_TOKEN` is. npm's token docs say January 2027; GitHub's changelog
of 2026-12-14 moved the date to February 28, 2027. Plan for January. After
that date a token-based Release run cannot publish.

release.yml therefore publishes with npm trusted publishing: the job's
GitHub OIDC token (`id-token: write`) is exchanged for a short-lived publish
token per package, and npm attaches provenance automatically. The publish
step carries no `NPM_TOKEN` or `NODE_AUTH_TOKEN`; a step before it installs
npm 11.21.3 (trusted publishing needs npm >= 11.5.1, and Node 22 ships
npm 10). The publishing job runs in the GitHub environment `npm-publish`,
whose deployment branches are `main` and `release/1.x`, and every npm entry
names that environment, so a copy of release.yml on another branch cannot
get a publish credential.

It fails closed. `release-publish.mjs` checks, after the publish decision
and before anything is uploaded, and refuses with a named error otherwise:
the npm on PATH is 11.5.1 or newer; GitHub's OIDC request variables are
present; and neither `NPM_TOKEN` nor a real `NODE_AUTH_TOKEN` is in the
environment (setup-node's `XXXXX-...` placeholder, which older setup-node
versions export, is not a credential). npm
therefore has no token to fall back to.

A token remains only for reading the restricted `@directive-run/toolkit`:
`NPM_READ_TOKEN`, read-only, used in the two toolkit-install steps and
nowhere else. There is no fallback to `NPM_TOKEN`: until `NPM_READ_TOKEN`
exists the toolkit step fails, before any publish. Trusted publishing never
grants read access.

Order (Product PROD-003 and PROD-004, 2027-01-01): trusted publishing is a
prerequisite of the 2.0.0 release, not a step after it. Do steps 0 to 2
below, then merge this pull request; the 2.0.0 publish is the first trusted
publish. Add the npm entries shortly before the merge: an entry unused for
2 days may expire.

pnpm compatibility, verified from source: `changeset publish` runs
`pnpm publish` in a pnpm workspace (`@changesets/cli` 2.31.1, `getPublishTool`),
and pnpm 9.15.0 packs the package and then runs `npm publish <tarball>` with the
npm on `PATH` (`runNpm(opts.npmPath, ["publish", ...])` in pnpm 9.15.0's
`dist/pnpm.cjs`). So the npm 11 that the workflow installs is what signs in
with the job's identity token, and pnpm itself never needs to support it.

Fallbacks if a trusted publish fails:

- Nothing falls back by itself. Reverting the trusted-publishing merge
  restores the token path, but that token cannot publish without a 2FA code
  (run 52908543129 failed with EOTP), so a revert is only useful with a new
  owner decision about credentials.
- After the cut-off: the owner publishes from a clean checkout of the release
  commit with npm and a 2FA code. Changesets has already bumped the versions
  on `main`:

  ```bash
  git checkout <release commit> && pnpm install --frozen-lockfile && pnpm -r --filter './packages/*' build
  cd packages/<dir> && npm publish --access public --otp <code>   # once per unpublished package
  ```

  Then run `npm view <name> version` for each package to check it arrived.

### 0. The `npm-publish` environment (owner)

At <https://github.com/directive-run/directive/settings/environments/new>:
Name `npm-publish`, Configure environment. Under "Deployment branches and
tags" choose "Selected branches and tags" and add the rules `main` and
`release/1.x` (a Release run on the unused `next` branch then stops before
publishing, which is intended). Do this before merging: if the pull request
merges first, GitHub creates the environment on the first run with no branch
rule, and nothing reports that. No required reviewers, no secrets (the publish needs none).
Save protection rules.

### 1. Add a trusted publisher to every package (owner)

Signed in at npmjs.com as an owner of `@directive-run`, open each URL below.
Under "Trusted Publisher", choose GitHub Actions and enter:

| Field                | Value           |
| -------------------- | --------------- |
| Organization or user | `directive-run` |
| Repository           | `directive`     |
| Workflow filename    | `release.yml`   |
| Environment name     | `npm-publish`   |
| Allowed actions      | allow direct publish (`npm publish`), not only staged publish |

The pipeline runs a direct `npm publish <tarball>`, so an entry that allows
only staged publishing refuses every package, and an entry cannot be edited
afterwards. Then save. The 18 packages this release publishes (all already exist on
npm). `lint` and `scaffold` are public too but unchanged in 2.0.0 (0.1.5 and
0.2.4 are already on npm), so they get an entry when they next change:

- <https://www.npmjs.com/package/@directive-run/ai/access>
- <https://www.npmjs.com/package/@directive-run/claude-plugin/access>
- <https://www.npmjs.com/package/@directive-run/cli/access>
- <https://www.npmjs.com/package/@directive-run/core/access>
- <https://www.npmjs.com/package/@directive-run/el/access>
- <https://www.npmjs.com/package/@directive-run/knowledge/access>
- <https://www.npmjs.com/package/@directive-run/lit/access>
- <https://www.npmjs.com/package/@directive-run/mcp/access>
- <https://www.npmjs.com/package/@directive-run/mutator/access>
- <https://www.npmjs.com/package/@directive-run/optimistic/access>
- <https://www.npmjs.com/package/@directive-run/query/access>
- <https://www.npmjs.com/package/@directive-run/react/access>
- <https://www.npmjs.com/package/@directive-run/sandbox/access>
- <https://www.npmjs.com/package/@directive-run/solid/access>
- <https://www.npmjs.com/package/@directive-run/sources/access>
- <https://www.npmjs.com/package/@directive-run/svelte/access>
- <https://www.npmjs.com/package/@directive-run/timeline/access>
- <https://www.npmjs.com/package/@directive-run/vue/access>

The 2.0 swap moves the name `@directive-run/core` from `packages/core` to
`packages/core-next`. The npm name does not change, so its entry keeps
working. `packages/core` becomes the private `@directive-run/core-v1`, which
is never published and needs no entry. The private packages
(`@directive-run/conformance`, `@directive-run/core-next` before the swap,
`@directive-run/vite-plugin-api-proxy`, `@sizls/ai-harness`) need none.

Notes:

- Every field must match exactly, or the publish fails with E404 even though
  the package exists. The workflow filename is the name only, not the path.
- An entry cannot be edited: delete it and add it again.
- npm documents that a new entry must complete its first successful publish
  within 2 days, or it becomes unusable; a failed run does not stop the clock. If a package's page shows its entry as
  expired, delete and re-add it before that package's next release.
- `repository.url` in each package.json already names
  `github.com/directive-run/directive`, which npm requires.

Bulk alternative, one command for all 18 (needs npm >= 11.15.0 on your
machine, 2FA on your npm account, and a session not using a 2FA-bypass
token). Approve 2FA on the first call; npm's site then offers to skip 2FA for
five minutes, which covers the rest:

```bash
for p in ai claude-plugin cli core el knowledge lit mcp mutator optimistic query react sandbox solid sources svelte timeline vue; do
  npm trust github "@directive-run/$p" --file release.yml --repo directive-run/directive --env npm-publish --allow-publish --yes
  sleep 2
done
```

### 2. A read-only token for the toolkit (owner)

1. At <https://www.npmjs.com/settings/~/tokens/granular-access-tokens/new>
   (signed in as an owner of `@directive-run`): Token name
   `directive-release-read`; Packages and scopes: Read only, scope
   `@directive-run`; no organization access; no 2FA bypass (it does not
   publish). Pick the longest expiry allowed and note the date.
2. Save it as the secret `NPM_READ_TOKEN` at
   <https://github.com/directive-run/directive/settings/secrets/actions/new>.
   Both toolkit-install steps read it, and nothing else does.

### 3. After the first trusted publish succeeds

1. Check the Release run is green and that a published version's page on
   npmjs.com shows a provenance badge.
2. For each package, at its `/access` page above, set Publishing access to
   "Require two-factor authentication and disallow tokens". The trusted
   publisher keeps working; tokens can no longer publish.
3. Delete `NPM_TOKEN` at
   <https://github.com/directive-run/directive/settings/secrets/actions>, and
   revoke it at <https://www.npmjs.com/settings/~/tokens>.

`release/1.x` keeps its own copy of release.yml. Cherry-pick this change onto
it before its next publish after the cut-off, or 1.x patches cannot publish.
Its runs use the same filename and environment, so the entries above cover
them.

## Shipping 2.0.0 (owner)

Once the 2.0 split is on `main`, the Version Packages pull request shows
2.0.0. Merging it alone publishes nothing: the Release run stops with "Major
publish needs the owner's go". To publish:

0. First make the Release run work again (see "The release needs the
   toolkit" above). Until `NPM_TOKEN` can read `@directive-run/toolkit`, the
   Release run on the merge fails before the changesets step, so the Version
   Packages pull request stays at the old 1.36.1 and never shows 2.0.0. The
   first green Release run after the fix is the rehearsal: it is the first
   time the API extraction, skeleton check, `check:packages` and
   `smoke:install` run on the 2.0 tree. Do not go on until it is green and
   the pull request's body shows `@directive-run/core@2.0.0`.
1. Set the repository variable `ALLOW_MAJOR_PUBLISH` to `2`, either at
   <https://github.com/directive-run/directive/settings/variables/actions>
   (New repository variable, Name `ALLOW_MAJOR_PUBLISH`, Value `2`) or with
   `gh variable set ALLOW_MAJOR_PUBLISH --body 2 -R directive-run/directive`.
2. Start CI on the Version Packages pull request and wait until all six
   required checks pass (see "Checks on the Version Packages pull request"
   below). `main` will not let it merge before that.
3. Merge the Version Packages pull request. If it was merged before step 1,
   re-run the failed Release run from the Actions tab instead.

Afterwards:

- The Release run is green, including "Verify npm dist-tags", and
  `npm view @directive-run/core dist-tags` shows `latest: 2.0.0`.
- Delete the variable:
  `gh variable delete ALLOW_MAJOR_PUBLISH -R directive-run/directive`. It
  only ever allows the major it names, but a leftover go is easy to forget.
- Merge the 2.0 docs (directive-docs pull request "Docs for Directive 2.0")
  only after `latest` shows 2.0.0, so the site never documents a version
  people cannot install.

## Rolling back 2.0.0 (owner)

npm does not let a release be taken back cleanly: unpublishing is limited to
the first 72 hours, and a version number can never be reused. So a rollback
points `latest` back at 1.x and marks 2.0.0 as deprecated; the fix ships
forward as 2.0.1. Nothing here deletes anything.

1. Point `latest` back at the last 1.x of every package the release moved.
   These were `latest` just before 2.0.0 (recorded 2026-12-21; if a 1.x
   patch shipped since, use the `v1-latest` tag's version for the fixed
   group instead of 1.36.0):

   ```bash
   for p in core react vue svelte solid lit ai cli knowledge claude-plugin; do
     npm dist-tag add "@directive-run/$p@1.36.0" latest
   done
   npm dist-tag add @directive-run/el@1.1.4 latest
   npm dist-tag add @directive-run/query@1.3.1 latest
   npm dist-tag add @directive-run/sources@0.3.3 latest
   npm dist-tag add @directive-run/timeline@0.4.1 latest
   npm dist-tag add @directive-run/mutator@0.4.2 latest
   npm dist-tag add @directive-run/optimistic@0.2.3 latest
   npm dist-tag add @directive-run/mcp@0.6.30 latest
   npm dist-tag add @directive-run/sandbox@0.4.29 latest
   ```

   npm asks for a one-time code on each command when the account has
   two-factor authentication on (add `--otp <code>`).
2. Deprecate the bad versions, so installs warn and point at the way back:
   `npm deprecate @directive-run/core@2.0.0 "Pinned back to 1.36.0 while 2.0.1 is prepared. See https://github.com/directive-run/directive/issues"`
   (repeat for each package and version the release published).
3. If the 2.0 docs are live, revert their merge in directive-docs; the site
   redeploys from `main`.
4. Fix forward on `main` with a patch changeset. When 2.0.1 is published,
   `latest` moves to it, and step 2's deprecation stays on 2.0.0 only.

People who already installed 2.0.0 keep it until they reinstall; the
deprecation message is how they learn to move.

## The release/1.x branch

Cut it once, from `main`, before the 2.0 split merges, so it holds the last
1.x:

```bash
git fetch origin
git push origin origin/main:refs/heads/release/1.x
```

Then (owner) give it the same branch protection as `main`, and make sure the
release secrets (`NPM_TOKEN`) are not restricted to `main`. `release/1.35` is
stale (core 1.34.1) and is not used.

To ship a 1.x patch:

1. Branch from `release/1.x`, fix, add a changeset, and open the pull request
   against `release/1.x`. CI runs on it, and on pushes to `release/1.x`.
2. After it merges, release.yml opens a Version Packages pull request against
   `release/1.x`. Merging it publishes:
   - while `latest` is an older 1.x: a plain publish, and `latest` moves to
     the patch;
   - once `latest` is 2.x: under `v1-latest`, and `latest` stays on 2.x. Users
     get the patch with a `^1` range or `npm i @directive-run/core@v1-latest`.
3. If the fix applies to 2.x too, land it on `main` in its own pull request.
   Do not merge `release/1.x` into `main`.

The changesets action creates a GitHub release for each published package,
and GitHub may label a 1.x patch's release "Latest". The docs site and
`fetch-api-reference.sh` pick releases by major, so what they read does not
change.

## Before 2.0.0

- [ ] This pipeline (two lines, the publish gate, CI that describes its own
      tree) is on `main`.
- [ ] `release/1.x` is cut from `main` (above).
- [ ] Release runs get past the toolkit step (`NPM_TOKEN`, above).
- [ ] The swap commit: `packages/core-next` takes the name
      `@directive-run/core` (not private, version), `packages/core` becomes
      the private `@directive-run/core-v1`, and it also updates the bench v1
      baseline, `packages/conformance/helpers/engine.ts`, `ci.yml`,
      `packages/conformance/contracts/api-surface.test.ts` and
      `packages/knowledge/api-skeleton.md` (regenerated against 2.0).
      `generate-api-skeleton.ts` lists undocumented exports from
      `packages/core/dist`, which becomes the 1.x copy: point it at the
      package named `@directive-run/core` in the same commit.
- [ ] Pin the open `>=` `@directive-run` ranges in architect, policypilot,
      ruleforge, arbiter, sentinel, guardrails, cortex and fleetops (owner
      approves the cross-repo pull requests).
- [ ] Owner: the two steps under "Shipping 2.0.0".

## Local tarball checks (optional)

These scripts pack core-next and the CLI into tarballs and check them. They
run locally, write only to `$OUT` and a temp directory, and publish nothing.
They are not part of the release (there is no prerelease); they stay useful
as a pre-publish check of the 2.0 build. Build `@directive-run/knowledge`
and `@directive-run/scaffold` first on a fresh clone (the CLI's build reads
them).

```bash
OUT=$(mktemp -d)/tarballs
V=2.0.0-beta.0   # names the tarballs; nothing is published
pnpm --filter @directive-run/core pack:alpha --version $V --out "$OUT"
pnpm --filter @directive-run/core pack:cli --version $V --out "$OUT"
pnpm --filter @directive-run/core smoke:alpha "$OUT/directive-run-core-$V.tgz" --version $V
pnpm --filter @directive-run/core smoke:cli "$OUT/directive-run-cli-$V.tgz" --version $V
pnpm --filter @directive-run/core consumer:alpha "$OUT/directive-run-core-$V.tgz" --version $V
```

What each proves (exit 0 on each):

- **pack:alpha** writes `directive-run-core-$V.tgz`, a copy of
  `packages/core-next` as `@directive-run/core` (not private).
- **pack:cli** writes `directive-run-cli-$V.tgz` with `directive migrate 2`,
  its `workspace:` dependencies replaced by versions that are on npm.
- **smoke:alpha** npm-installs the tarball in an empty directory, loads every
  subpath by `import` and `require` under all three builds, runs publint and
  are-the-types-wrong, and checks the opt-in features (`E_FEATURE_MISSING`
  when one is not configured) and their types.
- **smoke:cli** installs the CLI tarball and runs `migrate 2` on a small 1.35
  sample.
- **consumer:alpha** (the gate) copies the Aperture lab twice, installs 1.35
  in one copy and the tarball in the other (after `migrate 2` and the settle
  patch), builds, serves and runs the lab's parity check in each, and
  compares the reports. A difference fails unless
  `packages/core-next/scripts/alpha/consumer-approved.json` lists it with a
  reason (owner approves each row). With no lab on disk it exits 2 and
  claims nothing.

**The settle patch.** The codemod leaves a `// TODO(directive-2):` line where
a person has to decide. `packages/core-next/scripts/alpha/consumer-settle.patch`
is the hand edit that settles the lab's four, and the gate applies it after
`migrate 2`. The gate fails if the patch no longer applies or a TODO is left,
so a codemod change that adds, moves or rewords a TODO needs a matching patch
change in the same pull request.

`api-reference:alpha` generates a 2.x `api-reference.json` from core-next and
checks that `fetch-api-reference.sh` would select it from a 2.x release tag.
The GitHub prerelease step that used to follow it is retired.

## Checks on the Version Packages pull request

The Version Packages pull request is pushed by the release bot with
`GITHUB_TOKEN`. `main` requires six checks (build-and-test, conformance,
oracle-guard, package-checks, examples, e2e) with `enforce_admins` on, so it
cannot merge until all six pass on its head. How each one gets there
(checked 2026-12-12 on #380 and on #175, the last Version Packages pull
request merged):

- **oracle-guard** needs nothing. release.yml's `guard-release-pr` job
  dispatches it on each new head (#380's head shows it passing).
- **The other five** come from ci.yml, and the bot's push does not start
  them. It creates a CI run for the new head that stops at "action required"
  and runs no job: on #380's head `5bec9ca6` that is
  <https://github.com/directive-run/directive/actions/runs/44667040434>. The
  owner starts it: open the waiting CI run (the pull request's Checks tab, or
  <https://github.com/directive-run/directive/actions/workflows/ci.yml?query=branch%3Achangeset-release%2Fmain>)
  and approve or re-run it. On #175 the CI run on the merged head is attempt
  2, started by the owner, and all six passed.
- If no CI run is waiting for the head, close and reopen the pull request
  (the owner did this on #175 too). ci.yml runs on the `reopened` event.

Each Release run on `main` rewrites the pull request, so check that the
six passes are on its current head before merging.

As a second guard, `release.yml` re-runs build, typecheck, tests and the
package checks (`check:packages`, `smoke:install`) before the publish step,
so a publish refuses if any of them fail.

Follow-up: a GitHub App token for the Version step would start CI by itself.
It needs a credential the owner creates, so it is not part of this change.
