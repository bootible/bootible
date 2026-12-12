#!/usr/bin/env bash
# Gets one handheld Linux system's userland into a local container image,
# bootible-system:<target>, for in-system.sh to start the app in.
#
#   fetch.sh <target> <work dir>
#
# Where each comes from is in systems.mts. Writes to $GITHUB_ENV:
#   SYSTEM_IMAGE  the local image
#   SYSTEM_FROM   what it was made from, with the digest or checksum
#   SKIP_REASON   set instead when the system couldn't be downloaded: that is a
#                 skip, never a failure of the app
# Anything else that goes wrong is this script's fault and fails the step.
# Needs: docker, jq, curl, and per system: aws + qemu-img (SteamOS), btrfs-progs
# + xz (ChimeraOS). Runs sudo for loop devices and mounts.
set -euo pipefail

[ $# -eq 2 ] || { echo "usage: fetch.sh <target> <work dir>" >&2; exit 2; }
TARGET=$1 WORK=$2
HERE=$(cd "$(dirname "$0")" && pwd)
ENV_FILE=${GITHUB_ENV:-/dev/null}
IMAGE=bootible-system:$TARGET
mkdir -p "$WORK"

log() { echo "[fetch $(date -u +%H:%M:%S)] $*"; }
skip() {
  echo "SKIP_REASON=$*" >> "$ENV_FILE"
  echo "::warning title=$TARGET skipped::$*"
  exit 0
}
done_() {
  echo "SYSTEM_IMAGE=$IMAGE" >> "$ENV_FILE"
  echo "SYSTEM_FROM=$*" >> "$ENV_FILE"
  log "made $IMAGE from $*"
  exit 0
}
pull() { # <ref>: three tries, then a skip
  local ref=$1
  for try in 1 2 3; do
    docker pull -q "$ref" && return 0
    [ "$try" -lt 3 ] && sleep 20
  done
  skip "couldn't pull $ref"
}
# digest_of <ref>: the registry digest <ref> was pulled at, as repo@sha256:...
digest_of() {
  local repo=${1%:*} d
  repo=${repo#docker.io/}
  d=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$1" 2>/dev/null \
    | grep -m 1 -E "^(docker\.io/)?$repo@" || true)
  echo "${d:-$1}"
}
# import_tree <dir>: the directory, as root sees it, becomes $IMAGE.
import_tree() {
  sudo tar -C "$1" --numeric-owner -cf - . | docker import - "$IMAGE" > /dev/null
}

source_json=$(npx tsx "$HERE/systems.mts" source "$TARGET")
field() { jq -r --arg k "$1" '.[$k] // empty' <<<"$source_json"; }
KIND=$(field kind) REF=$(field ref)

case "$KIND" in
  oci)
    log "pulling $REF"
    pull "$REF"
    docker tag "$REF" "$IMAGE"
    done_ "$(digest_of "$REF")"
    ;;

  cachyos)
    grep -qw avx2 /proc/cpuinfo || skip "this runner's CPU can't run x86-64-v3 packages"
    log "pulling $REF"
    pull "$REF"
    packages=$(npx tsx "$HERE/systems.mts" cachyos-packages) \
      || skip "couldn't read CachyOS Handheld's install list from GitHub"
    log "installing CachyOS Handheld's default packages: $(wc -l <<<"$packages")"
    docker rm -f bootible-cachyos > /dev/null 2>&1 || true
    # shellcheck disable=SC2086 # one word per package
    if ! docker run --name bootible-cachyos "$REF" \
        pacman -Syu --noconfirm --needed $packages > "$WORK/pacman.log" 2>&1; then
      tail -n 40 "$WORK/pacman.log"
      if grep -qE 'failed retrieving file|could not resolve host|failed to synchronize' "$WORK/pacman.log"; then
        skip "couldn't download CachyOS packages from its mirrors"
      fi
      echo "::error::pacman could not install CachyOS Handheld's package list (log above)"
      exit 1
    fi
    tail -n 5 "$WORK/pacman.log"
    docker commit bootible-cachyos "$IMAGE" > /dev/null
    docker rm bootible-cachyos > /dev/null
    done_ "$(digest_of "$REF") + CachyOS Handheld's default packages"
    ;;

  frzr)
    repo=${REF#ghcr.io/} repo=${repo%%:*} tag=${REF##*:}
    token=$(curl -fsS "https://ghcr.io/token?scope=repository:$repo:pull" | jq -r .token) \
      || skip "couldn't reach ghcr.io for $REF"
    manifest=$(curl -fsS -H "Authorization: Bearer $token" \
      -H "Accept: application/vnd.oci.image.manifest.v1+json" \
      "https://ghcr.io/v2/$repo/manifests/$tag") || skip "couldn't read $REF's manifest"
    digest=$(jq -r '.layers[0].digest' <<<"$manifest")
    file=$(jq -r '.layers[0].annotations["org.opencontainers.image.title"]' <<<"$manifest")
    [[ "$digest" == sha256:* && "$file" == *.img.tar.xz ]] \
      || { echo "::error::$REF is not a frzr image: $manifest"; exit 1; }
    log "downloading $file ($digest)"
    curl -fL --retry 3 --retry-delay 10 -sS -H "Authorization: Bearer $token" \
      -o "$WORK/$file" "https://ghcr.io/v2/$repo/blobs/$digest" || skip "couldn't download $file"
    echo "${digest#sha256:}  $WORK/$file" | sha256sum -c - || skip "$file arrived damaged (checksum mismatch)"
    # frzr installs it with `tar xJOf - | btrfs receive`; so does this.
    sudo modprobe btrfs || true
    truncate -s 24G "$WORK/frzr.btrfs"
    mkfs.btrfs -q "$WORK/frzr.btrfs"
    mkdir -p "$WORK/frzr"
    sudo mount -o loop "$WORK/frzr.btrfs" "$WORK/frzr"
    tar -xJOf "$WORK/$file" | sudo btrfs receive --quiet "$WORK/frzr"
    rm -f "$WORK/$file"
    sub=$(sudo find "$WORK/frzr" -mindepth 1 -maxdepth 1 -type d | head -n 1)
    [ -n "$sub" ] || { echo "::error::$file held no subvolume"; exit 1; }
    log "importing $(basename "$sub")"
    import_tree "$sub"
    sudo umount "$WORK/frzr"
    rm -f "$WORK/frzr.btrfs"
    done_ "$REF = $file ($digest)"
    ;;

  baked-vm)
    for name in R2_ACCOUNT_ID R2_BUCKET AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
      [ -n "${!name:-}" ] || skip "no R2 secrets to download the baked SteamOS image (a pull request from a fork)"
    done
    key=$(field key) sha256=$(field sha256) version=$(field version)
    log "downloading $key"
    aws --endpoint-url "https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com" \
      s3 cp --no-progress "s3://$R2_BUCKET/$key" "$WORK/steamos.qcow2" || skip "couldn't download $key from R2"
    echo "$sha256  $WORK/steamos.qcow2" | sha256sum -c - || skip "$key arrived damaged (checksum mismatch)"
    # SteamOS keeps two read-only root filesystems (A/B). The one that holds the
    # version the bake reached is the one the VM boots.
    qemu-img convert -O raw "$WORK/steamos.qcow2" "$WORK/steamos.raw"
    rm -f "$WORK/steamos.qcow2"
    loop=$(sudo losetup -fP -r --show "$WORK/steamos.raw")
    sudo udevadm settle || true
    mkdir -p "$WORK/root"
    found=
    for part in $(lsblk -lnpo NAME "$loop" | tail -n +2); do
      sudo mount -o ro "$part" "$WORK/root" 2>/dev/null || continue
      osr=$WORK/root/etc/os-release
      [ -f "$osr" ] || osr=$WORK/root/usr/lib/os-release
      if sudo grep -qx 'ID=steamos' "$osr" 2>/dev/null; then
        v=$(sudo sed -n 's/^VERSION_ID=//p' "$osr" | tr -d '"')
        log "$part ($(lsblk -no PARTLABEL "$part")): SteamOS $v"
        if [ "$v" = "$version" ]; then
          import_tree "$WORK/root"
          found=$part
        fi
      fi
      sudo umount "$WORK/root"
      [ -n "$found" ] && break
    done
    sudo losetup -d "$loop"
    rm -f "$WORK/steamos.raw"
    [ -n "$found" ] || { echo "::error::no SteamOS $version root filesystem in $key"; exit 1; }
    done_ "$key (sha256 $sha256), root filesystem $(basename "$found")"
    ;;

  *) echo "::error::fetch.sh: no way to get a $KIND system" >&2; exit 1 ;;
esac
