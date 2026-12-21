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
