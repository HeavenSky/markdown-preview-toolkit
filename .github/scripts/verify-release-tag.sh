#!/usr/bin/env bash
set -euo pipefail

ref="refs/tags/${TAG:?Missing release tag}"
git check-ref-format "$ref"
if ! refs="$(timeout 15s git ls-remote --exit-code origin "$ref" "$ref^{}")"; then
	echo "::error::Unable to resolve the existing release tag $TAG"
	exit 1
fi
tag_commit="$(awk -v ref="$ref" '$2 == ref { tag = $1 } $2 == ref "^{}" { peeled = $1 } END { print peeled ? peeled : tag }' <<< "$refs")"
if [[ -z "$tag_commit" || "$tag_commit" != "${EXPECTED_COMMIT:?Missing release commit}" ]]; then
	echo "::error::Release tag $TAG does not point to the selected commit"
	exit 1
fi
