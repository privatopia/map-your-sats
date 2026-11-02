# Reproducing a Map Your Sats container release

This is the canonical procedure for independently checking a Map Your Sats
container release. The normal deployment path is in
[`docs/deployment.md`](docs/deployment.md). This procedure is for advanced
users who want to verify the release files and rebuild one native platform.

Map Your Sats releases are signed by GitHub Actions. The Release workflow creates
GitHub artifact attestations (Sigstore-backed SLSA build provenance) for:

1. `map-your-sats-vX.Y.Z.release.json`, a small JSON mapping that binds the tag and
   commit to one immutable OCI image index and its `linux/amd64` and
   `linux/arm64` image manifests;
2. `map-your-sats-vX.Y.Z-source.tar.gz`, a `git archive` of the tagged commit;
3. `SHA256SUMS`, listing the two files above;
4. the OCI image index in GHCR.

An attestation proves which repository and workflow produced a file. It does not
prove that the workflow's build is faithful to the source; the native rebuild in
step 3 is the independent check. Mutable image tags and workflow status are not
substitutes for either.

## Requirements

You need Git, the [GitHub CLI](https://cli.github.com/) (`gh`), Docker with
Buildx and native Linux hardware for the platform being checked. The checked-in
Bake target selects Buildx's local platform. Do not use QEMU or another emulated
platform for this comparison.

The commands below use `v0.1.0` as an example. Replace it with the release you
are checking.

## 1. Verify the release files

Download the release files into an empty directory without renaming them, then
compare them against `SHA256SUMS` and verify each attestation:

```sh
TAG=v0.1.0
REPO=privatopia/map-your-sats
mkdir "release-$TAG" && cd "release-$TAG"
gh release download "$TAG" --repo "$REPO"
sha256sum --check SHA256SUMS
for file in SHA256SUMS map-your-sats-"$TAG".release.json map-your-sats-"$TAG"-source.tar.gz; do
  gh attestation verify "$file" --repo "$REPO" \
    --signer-workflow "$REPO/.github/workflows/release.yml" \
    --source-ref "refs/tags/$TAG"
done
MAPPING="$(pwd)/map-your-sats-$TAG.release.json"
```

Reject the release if `SHA256SUMS` lists other files, a checksum differs, or any
attestation is missing or names another repository, workflow or source ref.
`--source-ref` needs a current GitHub CLI.

Clone or open the canonical repository and fetch the tag:

```sh
git clone https://github.com/privatopia/map-your-sats.git
cd map-your-sats
git fetch --force origin "refs/tags/$TAG:refs/tags/$TAG"
COMMIT=$(git rev-parse "$TAG^{commit}")
printf '%s\n' "$COMMIT"
```

The source archive is a `git archive` of that commit. Its uncompressed tar must
match a local archive exactly:

```sh
cmp <(gzip -dc "../release-$TAG/map-your-sats-$TAG-source.tar.gz") \
  <(git archive --format=tar --prefix="map-your-sats-${TAG#v}/" "$COMMIT")
```

Open the verified mapping. It has this deliberately small shape:

```json
{
  "schemaVersion": 1,
  "source": {
    "tag": "v0.1.0",
    "commit": "40 lowercase hexadecimal characters"
  },
  "image": {
    "name": "ghcr.io/privatopia/map-your-sats",
    "indexDigest": "sha256:64 lowercase hexadecimal characters",
    "platforms": {
      "linux/amd64": "sha256:64 lowercase hexadecimal characters",
      "linux/arm64": "sha256:64 lowercase hexadecimal characters"
    }
  }
}
```

Confirm that `source.tag` equals `$TAG` and `source.commit` exactly equals the
printed `$COMMIT`. Do not continue with a mapping for another tag, commit, image
name, schema, or platform set.

## 2. Inspect the published OCI descriptors

Copy `image.name` and `image.indexDigest` from the verified mapping, then inspect
that immutable reference and verify its attestation:

```sh
IMAGE=ghcr.io/privatopia/map-your-sats
INDEX_DIGEST=sha256:replace-with-the-mapping-index-digest
docker buildx imagetools inspect "$IMAGE@$INDEX_DIGEST"
gh attestation verify "oci://$IMAGE@$INDEX_DIGEST" --repo "$REPO" \
  --signer-workflow "$REPO/.github/workflows/release.yml" \
  --source-ref "refs/tags/$TAG"
```

Buildx must report the same index digest and exactly the mapped `linux/amd64`
and `linux/arm64` image-manifest digests. Registry resolution by immutable digest
must succeed. Do not substitute a version, minor, or `latest` tag for this
check. `gh attestation verify "oci://$IMAGE:${TAG#v}" --repo "$REPO"` checks
what a tag currently points to, which is useful before pulling by tag but not a
replacement for the digest.

## 3. Rebuild the native platform

Check out the release commit and require a clean tree. A different file in the
Docker build context is a different source build.

```sh
git switch --detach "$COMMIT"
test -z "$(git status --porcelain --untracked-files=all)"
docker buildx bake --check reproduce
```

Confirm the native platform before building:

| Docker host architecture | Mapping entry |
| ------------------------ | ------------- |
| `linux/x86_64`           | `linux/amd64` |
| `linux/aarch64`          | `linux/arm64` |

```sh
docker info --format '{{.OSType}}/{{.Architecture}}'
docker buildx bake --print reproduce
```

The resolved Bake target must name only the corresponding Linux platform. Stop
if the host or target is different, or if the builder reaches that platform
through emulation.

Build from the clean release checkout with the same public metadata used by the
release workflow:

```sh
export IMAGE=ghcr.io/privatopia/map-your-sats
export VERSION="${TAG#v}"
export MAPYOURSATS_SOURCE_URL=https://github.com/privatopia/map-your-sats
export VCS_REF="$COMMIT"
export SOURCE_DATE_EPOCH="$(git show -s --format=%ct "$COMMIT")"
docker buildx bake reproduce --no-cache --metadata-file local-build.json
```

The `reproduce` target does not push or load an image. It writes Buildx result
metadata while retaining the result in the builder's content store. Display the
local OCI image-manifest descriptor:

```sh
grep -A8 '"containerimage.descriptor"' local-build.json
```

Its media type must be `application/vnd.oci.image.manifest.v1+json`, its
platform must be the native platform above, and its `digest` must exactly equal
the corresponding `image.platforms` digest in the verified mapping. Equality of
those complete `sha256:` strings is a successful native reproduction.

The local build does not reproduce the multi-platform index. That index is a
registry object joining both platform manifests. Compare the local descriptor
to the mapped platform manifest, and inspect the index separately as in
step 2.

## What the comparison means

A matching descriptor establishes that this Buildx build produced the same OCI
image manifest, configuration and ordered compressed layers as the published
release for the selected native platform. Because content digests cover those
objects, a changed file, label, command, base-image manifest or layer changes
the result.

It does not establish that the other platform matches, that the source or base
image is free of vulnerabilities, or that your compiler, Docker daemon,
hardware and network were independently trustworthy. Together with the
attestations, it shows that the image GitHub Actions published for this
platform is the one the tagged source builds.

Buildx writes informational `buildx.build.provenance` into the local metadata
file even though the target disables attached provenance. The comparison field
is `containerimage.descriptor.digest`. The Bake contract fixes OCI media types,
compression, BuildKit compatibility behavior and timestamp rewriting, but a
future incompatible Docker or BuildKit change can still cause a mismatch. In
that case, keep the release files and full build output, identify the first
different OCI object, and do not treat the release as reproduced.
