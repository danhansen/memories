#!/usr/bin/env bash
set -euo pipefail

tag="$1"
revision="$2"
[[ "$tag" =~ ^fork-v[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$revision" =~ ^[a-f0-9]{40}$ ]]
[[ "$revision" == "$(git rev-parse HEAD)" ]]

root="$(pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/memories/scripts" release "$work/image"
cp -a appinfo l10n img js lib templates COPYING README.md CHANGELOG.md exiftest* composer* "$work/memories/"
cp -a scripts/playback-{policy-schema,policy-socket.php,request-start.php} "$work/memories/scripts/"
(
    cd "$work/memories"
    sh "$root/scripts/get-bin-ext.sh"
)

for arch in amd64 arm64; do
    filename="go-vod-$arch"
    if [[ "$arch" == arm64 ]]; then filename=go-vod-aarch64; fi
    (
        cd go-vod
        CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -buildvcs=false \
            -ldflags="-s -w" -o "$work/memories/bin-ext/$filename" .
    )
done
tar --owner=0 --group=0 --numeric-owner -C "$work" -czf release/memories.tar.gz memories

install -m 0755 "$work/memories/bin-ext/go-vod-aarch64" "$work/image/go-vod"
install -m 0644 go-vod/LICENSE "$work/image/copyright"
image="localhost/memories-go-vod:$tag"
docker build --platform linux/arm64 --build-arg MEMORIES_REVISION="$revision" \
    --tag "$image" --file go-vod/Containerfile.fork "$work/image"
docker image save "$image" | gzip -1 > release/go-vod-arm64.tar.gz
