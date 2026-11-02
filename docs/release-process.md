# Container release process

This is the maintainer and developer procedure for publishing Map Your Sats
container releases. End users should follow the concise release validation in
the [README](../README.md#validating-a-release) and the normal
[deployment guide](deployment.md). Advanced users who want to rebuild a release
should use [REPRODUCIBILITY.md](../REPRODUCIBILITY.md).

## Release identities

`package.json` is the version authority. Keep both `package-lock.json` version
fields and the changelog in sync.

An annotated `vX.Y.Z` Git tag names the source commit. Releases are signed by
GitHub Actions, not by a maintainer key: the Release workflow creates
[GitHub artifact attestations](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations)
(Sigstore-backed SLSA build provenance, issued through the workflow's OIDC
identity) for every release file and for the container image. The release files
are:

- `map-your-sats-vX.Y.Z.release.json`, a small mapping that binds the tag and
  commit to the immutable OCI index and the explicit `linux/amd64` and
  `linux/arm64` image manifests;
- `map-your-sats-vX.Y.Z-source.tar.gz`, a `git archive` of the tagged commit;
- `SHA256SUMS`, listing the other two files.

The image attestation is stored next to the image in GHCR. Mutable GHCR tags are
convenience pointers, not release authority. Reproducible builds remain the
independent check that the published image matches the source; see
[REPRODUCIBILITY.md](../REPRODUCIBILITY.md).

## One-time repository setup

The Release workflow publishes on any pushed `v*` tag, so GitHub settings decide
who can start a release and who approves it. A repository admin sets these up
once in the repository settings on GitHub.

### The `release` environment

The `publish` and `release` jobs run in the `release` environment. Create it
under **Settings → Environments → New environment**, name it exactly `release`,
then:

1. Enable **Required reviewers** and add the maintainers who may approve a
   release. Enable **Prevent self-review** when more than one maintainer is
   available, so the person who pushed the tag cannot approve it alone.
2. Under **Deployment branches and tags**, choose **Selected branches and
   tags** and add a tag rule for `v*`. Remove any branch rules, so no branch
   run can use the environment.
3. Leave **Allow administrators to bypass configured protection rules**
   disabled.

The environment holds no secrets; the jobs use the workflow token and OIDC.
If the environment does not exist, GitHub creates it on the first run without
reviewers, so create it before pushing the first tag.

A release run pauses twice for approval: before the `publish` job tags and
attests the container image, and before the `release` job attests the release
files and creates the draft release. Approve from the run page (**Review
deployments**) after checking that the tag, commit and earlier job results are
the expected ones. The native image builds run before the first approval and
push only untagged, unattested manifests by digest; nothing in them is a
release until `publish` is approved.

### A tag ruleset for `v*`

Under **Settings → Rules → Rulesets → New ruleset → New tag ruleset**:

1. Name it, for example, `Release tags`, and set **Enforcement status** to
   **Active**.
2. Under **Target tags**, add the pattern `v*`.
3. Enable **Restrict creations**, **Restrict updates** and **Restrict
   deletions**.
4. Under **Bypass list**, add only the maintainers (or the repository admin
   role) who cut releases.

Other collaborators then cannot create, move or delete release tags. The
workflow also refuses any tag whose commit is not on `origin/main`, and the
environment reviewers remain the final check.

## Pre-release checklist

- The `release` environment and the `v*` tag ruleset above exist and list
  the current maintainers.
- The default branch is `main` and protected; the workflow's ancestry check
  names it.
- Confirm the attest step produces SLSA build provenance
  (`gh attestation verify` shows predicate type
  `https://slsa.dev/provenance/v1`); otherwise switch to
  `actions/attest-build-provenance` pinned by SHA. Check it on the previous
  release, or a prerelease, with
  `gh attestation verify <file> --repo privatopia/map-your-sats --format json`
  and look for that `predicateType`. `gh attestation verify` only accepts that
  predicate type by default, so the release command's own verification also
  fails if it is missing.

## Guided release command

Run the release command with a version without a leading `v`:

```sh
npm run release -- 0.2.0
```

The command is resumable. It derives its state from Git, GitHub and the
registry, so re-run the same command after a pull request merge, a workflow
wait or a confirmation checkpoint. Its ignored status report is written to
`artifacts/releases/vX.Y.Z/status.json`; that report is evidence for the
operator, not release authority.

Use `--dry-run` to inspect the next action without changing Git or GitHub
release state. Use `--json` for an machine-readable report. Actions that push,
publish or abort still require an interactive `y/N` confirmation.

Stable versions and SemVer prereleases are supported. Leading `v` prefixes,
build metadata and inferred version bumps are deliberately rejected.

## Prepare the release pull request

Start from a clean local checkout whose `origin` fetch and push URLs target the
release repository pinned in `scripts/release/release.lib.mjs`. The GitHub repository must have a protected
default branch, and the local default branch must exactly match its remote. The
command:

1. Creates `release/vX.Y.Z`.
2. Updates `package.json` and both package-lock version fields when needed.
3. Dates the version section in `CHANGELOG.md` using the current UTC date and
   leaves a fresh `Unreleased` section above it.
4. Installs the locked dependency tree, regenerates `THIRD_PARTY_NOTICES.md`
   and runs the metadata check, the full non-browser repository check and the
   Buildx Bake check.
5. Shows the release notes, complete diff and exact changed-file set.
6. After a normal `y/N` confirmation, stages only the release allowlist,
   commits, pushes without force and opens a draft pull request.

The preparation allowlist is `CHANGELOG.md`, `package.json`,
`package-lock.json` and `THIRD_PARTY_NOTICES.md`. Any other tracked or untracked
change stops the command. Refine release notes with normal follow-up commits.
Do not amend or force-push the preparation branch. The command never marks the
pull request ready, approves it or merges it.

The command warns when the UTC date becomes stale before merge or tagging.
Update it in a follow-up commit when the delay is material. Crossing midnight
alone does not invalidate an otherwise reviewed preparation.

## Tag from the protected default branch

After the preparation pull request merges, fetch the protected default branch,
switch to it and fast-forward it to the remote. Re-run the same command. It
requires the current commit to be the release pull request merge commit and the
normal `Check` workflow to have succeeded for that exact commit. It also
revalidates the version, changelog and changed-file boundary.

The command then shows the release commit and asks for `y/N` confirmation. It
creates an annotated tag and pushes it. A failed push leaves the local tag
available for a safe retry; the command refuses a remote tag object that differs
from the local one.

The tag workflow checks that the tag is annotated, targets the checked-out
commit and that the commit is an ancestor of `origin/main`; a tag on any other
commit stops the release. It then re-verifies the version, normal checks,
license notices, Bake definition and narrow production runtime check. Native
GitHub-hosted amd64 and arm64 runners use `docker-bake.hcl` to publish one image
manifest each. A final job joins those immutable digests into an OCI index
containing exactly the `linux/amd64` and `linux/arm64` manifests. Stable releases
receive full version, minor and `latest` tags. Prereleases receive only their
prerelease version.

After a reviewer approves the `release` environment, the publish job attests
the OCI index with `actions/attest` and pushes the attestation to GHCR, so
`gh attestation verify oci://...` finds it next to the image.

## Attest and publish the release files

The final job waits for a second `release` environment approval. It copies the
release mapping, creates the
source archive with `git archive --format=tar` piped through `gzip -n`, writes
`SHA256SUMS`, attests all three files and creates a draft GitHub Release with
them attached. The jobs that attest have `id-token: write` and
`attestations: write`; no job holds a signing key. Checkouts in jobs with write
permissions use `persist-credentials: false`, so the workflow token is not left
in the working copy.

After pushing the tag, the command waits for the matching Release workflow to
appear and watches it through completion, including the waits for environment
approval. Press `Ctrl+C` to stop the local
watcher; this does not cancel the GitHub workflow. Re-run the same release
command later to resume. As soon as the successful workflow creates its draft
release, the command downloads the three files, checks them against
`SHA256SUMS`, and verifies the mapping's source tag, source commit, image name,
index digest and exact amd64 and arm64 manifest membership against the
registry. It then runs `gh attestation verify` for each file and for
`oci://IMAGE@INDEX_DIGEST`, requiring the repository, the Release workflow as
signer and the release tag as source ref. Any failure stops before publication.

The equivalent manual check for one file is:

```sh
gh attestation verify map-your-sats-vX.Y.Z.release.json \
  --repo privatopia/map-your-sats \
  --signer-workflow privatopia/map-your-sats/.github/workflows/release.yml \
  --source-ref refs/tags/vX.Y.Z
```

`--signer-workflow` rejects attestations made by any other workflow in the
repository, and `--source-ref` rejects attestations from a run for another tag
or branch. Use a current GitHub CLI; older versions lack `--source-ref`.

After one more `y/N` confirmation, the command publishes the draft and verifies
that the public mutable container tags resolve to the attested index.
Stable releases verify the full version, minor version and `latest` tags.
Prereleases verify only their full prerelease version. See
[REPRODUCIBILITY.md](../REPRODUCIBILITY.md) for independent manual inspection.

## Abort an unmerged preparation

To remove an abandoned, unmerged preparation, run:

```sh
npm run release -- abort 0.2.0
```

The command first reports exactly what it will close or delete, then asks for
`y/N` confirmation. It closes the open pull request, deletes the exact remote
release branch, switches to and fast-forwards the default branch, and deletes
the exact local release branch. The operation is resumable after partial
failure, and ignored artifacts are preserved.

Abort refuses to proceed if the release pull request merged, a local or remote
tag exists, any GitHub Release exists, the branch or base is unexpected, files
outside the preparation allowlist changed, local commits were not pushed, or
the worktree is dirty. After merge, either continue the release or use a normal
reviewed revert pull request. The tool never reverts the default branch.

## Workflow validation

Routine push and pull-request checks launch no browser. The release workflow
installs Chromium only for `npm run test:production`; it does not run the full
E2E suite. That command first runs `npm run test:production:http` for built
assets, production CSP and security headers, and configured-network discovery.
It then checks real bundled encryption-worker execution under CSP, that the Flow
view renders, and encrypted workspace save, reload, unlock and export. The
container check uses public synthetic network configuration and mocked browser
upstream responses. It does not establish live upstream health, full worker
coverage, panel usability or mobile behavior.

To run the HTTP portion locally against an already running built app or
container:

```sh
MAPYOURSATS_SMOKE_URL=http://127.0.0.1:3000 npm run test:production:http
```

When the production browser runtime check is part of the agreed validation
scope, install Chromium and run the combined command against that same server:

```sh
npx playwright install chromium
MAPYOURSATS_SMOKE_URL=http://127.0.0.1:3000 npm run test:production
```

Use the manual **Browser QA** workflow for a production runtime check or the
small E2E smoke suite. It has no push, pull-request or scheduled trigger and
cannot publish a release. Broader navigation, copy, layout and responsive
review belongs in separately scoped exploratory QA. The E2E suite is a minimal
smoke check, not a full-suite release gate. Run browser checks serially within
each checkout. Failure diagnostics stay under `artifacts/` and are retained by
the browser and release workflows for seven days. Passing non-browser checks
does not establish visual usability.

`MAPYOURSATS_SOURCE_URL` includes the project's public GitHub link in the UI, and
`VCS_REF` records the source commit in image metadata. The Bake contract supplies
both. Credentials must only be provided at runtime, never as build arguments,
because provenance can expose build arguments.

Local image checks do not prove a future GitHub publication or native ARM
behavior. Record those separately when the actual tag is published and the ARM
image is exercised.
