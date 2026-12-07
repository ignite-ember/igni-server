# Releasing igni server

A release is a version number, a commit on `main` of this repository
(`ignite-ember/igni-server`) or on a hotfix branch `release/<major>.<minor>.x`
([A hotfix release](#a-hotfix-release)), a signed git tag `v<version>` on that
commit with release notes, and the images and offline bundle built, signed
and sealed from it. Development is public, here; releases are built in
private, by `ignite-ember/igni__release`. That repository holds no source:
it calls [`.github/workflows/release.yml`](../.github/workflows/release.yml)
from this repository, and holds the `release` environment: a GitHub
environment that only `main` can deploy to, used as the gate for signing.
The jobs that sign run in it, Google trusts only its OIDC token to use the
release key in Cloud KMS, and it holds the four variables that name the key
and the identity allowed to sign with it. The bundle carries the paid module images, so it is never built in a
run of this public repository, whose CI artefacts anyone signed in to
GitHub can download (S27). This is the checklist;
[OFFLINE_UPDATES.md](OFFLINE_UPDATES.md) is what the release workflow does
with the commit and how a customer verifies the result.

## Before

- The release keys exist and are in the `release` GitHub environment of
  `igni__release` ([OFFLINE_UPDATES.md](OFFLINE_UPDATES.md), the last
  section). The release refuses to push an unsigned image, so without them
  nothing is released.
- CI is green on the commit, and so is the latest scheduled
  `vulnerability-scan.yml` run: a release does not ship a known, fixable
  HIGH or CRITICAL.
- `containers/release/modules.tsv` names the module versions this release
  carries, each already signed on GHCR.

## Steps

1. **The version.** Set it in `pyproject.toml`, `app/config.py`
   (`app_version`) and `charts/igni/Chart.yaml` (`appVersion`);
   `tests/test_one_version_number.py` fails if they disagree. Bump the
   chart's own `version` too when the chart changed.
2. **The changelog.** Move what is under `## [Unreleased]` in
   [CHANGELOG.md](../CHANGELOG.md) to `## [<version>] - <date>`, add the
   compare links at the bottom, and write `docs/releases/v<version>.md`:
   what a customer gets, what changed for them, how to upgrade, and the
   advisories it fixes. Security fixes name their GHSA or CVE identifier.
   Record the release in the published changelog article too
   (`docs/site-src/changelog.md`).
3. **The published docs.** Run `make docs-site` and commit the result.
   The site-docs snapshot (`docs/site/server/<major.minor>/`) is stamped
   from the app version's **major.minor** series, so a *new minor* starts a
   new snapshot and `scripts/sync-docs.mjs server` in igni-site picks it up;
   a *patch* within an existing minor reuses that snapshot — but you still
   edited the changelog article above, so regenerate either way.
   `tests/test_the_site_docs_are_generated.py` fails if you forget.
4. **Merge to `main`.** `cd.yml` runs the tests on the merged commit and
   nothing else; no image is built in this repository.
5. **Tag that commit**, signed, once its CD run has passed, and push the
   tag:

   ```sh
   git tag -s v<version> <commit> -m "igni server <version>"
   git push origin v<version>
   ```

6. **Build the release** from the tag, in `igni__release`:

   ```sh
   gh workflow run release.yml -R ignite-ember/igni__release -f ref=v<version>
   ```

   It refuses a ref that is not on `main` (or on the hotfix branch of its
   version, below), a tag that is not `v<version>` of the `pyproject.toml`
   it points at, and a commit with no passing CD run on its branch. Then it
   builds and pushes `igni-api` and `igni-portal` tagged `<sha>`,
   `<version>` and `latest` (`latest` only when no newer release is
   tagged), signs them and
   attests their SBOMs, seals `igni-bundle-<version>.tar` and keeps it as
   `ghcr.io/ignite-ember/igni-bundle:<version>`. Only the first build of a
   version is kept; later ones say so in the run and are CI artefacts of
   `igni__release` only, so bump the version for each release.
7. **Check what the release made.** Fetch the kept bundle (`oras pull
   ghcr.io/ignite-ember/igni-bundle:<version>`) and verify it as a
   customer would, with the public key you hold and not a copy from the
   run: `igni-import --bundle … --public-key cosign.pub
   --expect-version <version> --verify-only`, and `cosign verify` on both
   images. The commit in the bundle's MANIFEST (`# commit:`) is the one
   the tag points at.
8. **Publish the GitHub Release** on this repository, from the tag, with
   the notes:

   ```sh
   gh release create v<version> --repo ignite-ember/igni-server --verify-tag \
     --title "igni server <version>" --notes-file docs/releases/v<version>.md
   ```

## A hotfix release

When `main` holds work that is not to be released yet, a patch release is
made from a hotfix branch instead: `release/<major>.<minor>.x`, cut from
the last release tag of that minor, holding only the fixes it needs. The
release workflow accepts a ref on such a branch when:

- the branch is named for the version the ref carries (`0.14.3` →
  `release/0.14.x`) and holds the ref;
- the newest commit of `main` the ref holds is a `v<major>.<minor>.*`
  release tag: the branch was cut from one and took `main`'s later work
  only as cherry-picks, never as a merge;
- the version is newer than that tag;
- `cd.yml` passed on the ref, on a push to that branch. CD runs on pushes
  to `main` and `release/*.x`, and only runs the tests: no image is built
  and no tag moves.

Everything else is the same as a release from `main`: the version in three
files, the changelog and notes, the signed tag, the artefact pins, the
signatures. `latest` moves to the hotfix only when no newer release is
tagged, so a hotfix of an older minor leaves it on the newer release.

The release logic is always `main`'s (`igni__release` calls
`release.yml@main`), so a change to the guard lands on `main` and applies
to every branch. `cd.yml` is read from the branch that was pushed, so a
hotfix branch cut from a tag older than the change to it brings the
change over first (step 2).

1. **Cut the branch** from the release tag, once per minor, and push it.
   No workflow runs on this push.

   ```sh
   git fetch origin --tags
   git push origin 'v0.14.2^{commit}:refs/heads/release/0.14.x'
   ```

2. **Bring the tooling over**, when the tag predates it: a pull request
   into `release/0.14.x` that cherry-picks the commit giving `cd.yml` its
   `release/*.x` trigger. Its merge is the branch's first CD run.
3. **The fix**, as a pull request into `release/0.14.x`: cherry-pick it
   from `main` (`git cherry-pick -x <commit>`) or commit it there, and land
   it on `main` too when `main` needs it. CI runs on the pull request.
4. **The release commit**, as a pull request into `release/0.14.x`: steps
   1 to 3 of [Steps](#steps), the version bumped to `0.14.3`. Merge it
   once CI is green; `cd.yml` runs on the merge.
5. **Tag the merge commit** on `release/0.14.x`, signed, once that CD run
   has passed, and push the tag:

   ```sh
   git fetch origin
   git tag -s v0.14.3 origin/release/0.14.x -m "igni server 0.14.3"
   git push origin v0.14.3
   ```

6. **Build the release**, check it and publish the GitHub Release: steps
   6 to 8 of [Steps](#steps), with `-f ref=v0.14.3`.
7. **Bring the changelog to `main`**: a pull request into `main` that adds
   the `## [0.14.3]` section, its notes and the published changelog
   article. Never merge `release/0.14.x` into `main`, nor `main` into it.

## A security release

The same steps. The fix is prepared in a private fork of the advisory when
it must not be public before the release
([VULNERABILITY_MANAGEMENT.md](VULNERABILITY_MANAGEMENT.md), "Advisories
and CVE identifiers"), but a release is built from `main` or a hotfix
branch of this repository only, so the fix is public from its merge: have
the version, the changelog and the notes in the same merge, and tag and
build as soon as CD passes. Publish the advisory after the release is out,
and name the fixed version in it.
