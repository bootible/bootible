#!/bin/bash
# Bake a Bazzite test VM from Bazzite's published container image.
#
#   sudo bake.sh <image:tag> <ssh private key> <work dir>
#
# 1. Pulls the image (recording its digest) and adds one layer that turns SSH
#    on (Containerfile).
# 2. Builds a qcow2 with bootc-image-builder, with the user deck (password
#    bootible-test, in wheel) and the test key.
# 3. Boots it once in QEMU/KVM so Bazzite's first-boot jobs run here and not
#    in every test, checks SSH, and powers it off.
# 4. Compresses the disk to <work dir>/<target>-<tag>.qcow2 and writes
#    <work dir>/bake.env (VERSION, BUILD_ID, BRANCH, QCOW2, SHA256,
#    SOURCE_NAME, SOURCE_URL, SOURCE_SHA256).
#
# Runs as root (podman and bootc-image-builder need it) on an ubuntu GitHub
# runner or a local Linux or WSL shell with KVM.
# Needs: podman, qemu-system-x86_64, qemu-img, OVMF, ssh.
# BIB_IMAGE overrides the bootc-image-builder image.
set -euo pipefail

usage() { echo "usage: bake.sh <image:tag> <ssh private key> <work dir>" >&2; exit 2; }
[ $# -eq 3 ] || usage
IMAGE=$1 KEY=$(realpath "$2") WORK=$3
HERE=$(cd "$(dirname "$0")" && pwd)
SSH_PORT=${SSH_PORT:-2223}
BIB_IMAGE=${BIB_IMAGE:-quay.io/centos-bootc/bootc-image-builder:latest}
TAG=${IMAGE##*:}
REPO=${IMAGE%:*}
TARGET=${BAKE_TARGET:-$(basename "$REPO")}
LOCAL=localhost/bootible-bake-$TARGET:$TAG

log() { echo "[bake $(date -u +%H:%M:%S)] $*"; }
die() { log "FAILED: $*"; exit 1; }

[ "$(id -u)" -eq 0 ] || { echo "bake.sh: run as root" >&2; exit 1; }
[ -w /dev/kvm ] || { echo "bake.sh: /dev/kvm is missing or not writable" >&2; exit 1; }
[ "$TAG" != "$IMAGE" ] || die "give the image with an explicit tag, e.g. ghcr.io/ublue-os/bazzite-deck:44.20261006.1"
OVMF_CODE='' OVMF_VARS=''
for d in /usr/share/OVMF /usr/share/edk2/ovmf /usr/share/edk2/x64; do
  for s in _4M ""; do
    if [ -f "$d/OVMF_CODE$s.fd" ] && [ -f "$d/OVMF_VARS$s.fd" ]; then
      OVMF_CODE=$d/OVMF_CODE$s.fd OVMF_VARS=$d/OVMF_VARS$s.fd; break 2
    fi
  done
done
[ -n "$OVMF_CODE" ] || die "OVMF firmware not found"

mkdir -p "$WORK"
WORK=$(realpath "$WORK")
SERIAL=$WORK/serial.log
QEMU_PID=''
cleanup() { [ -n "$QEMU_PID" ] && kill "$QEMU_PID" 2>/dev/null || true; }
trap cleanup EXIT

# --- 1. Pull, and add SSH -------------------------------------------------------
log "pulling $IMAGE"
podman pull -q "$IMAGE" > /dev/null
DIGEST=$(podman image inspect --format '{{.Digest}}' "$IMAGE")
log "digest $DIGEST"
podman build -q --build-arg IMAGE="$IMAGE" -t "$LOCAL" -f "$HERE/Containerfile" "$HERE" > /dev/null
podman rmi -f "$IMAGE" > /dev/null || true

# --- 2. Build the disk ----------------------------------------------------------
PUB=$(ssh-keygen -y -f "$KEY")
cat > "$WORK/config.toml" <<EOF
[[customizations.user]]
name = "deck"
password = "bootible-test"
key = "$PUB"
groups = ["wheel"]

[[customizations.filesystem]]
mountpoint = "/"
minsize = "60 GiB"
EOF
rm -rf "$WORK/output" "$WORK/store"
mkdir -p "$WORK/output" "$WORK/store"
# bootc-image-builder reads the image from podman's own store, wherever it is.
STORE=$(podman info --format '{{.Store.GraphRoot}}')
log "building the disk with $BIB_IMAGE"
podman run --rm --privileged --pull=newer \
  --security-opt label=type:unconfined_t \
  -v "$WORK/config.toml:/config.toml:ro" \
  -v "$WORK/output:/output" \
  -v "$WORK/store:/store" \
  -v "$STORE:/var/lib/containers/storage" \
  "$BIB_IMAGE" --type qcow2 --rootfs btrfs --progress verbose "$LOCAL"
podman rmi -f "$LOCAL" > /dev/null || true
rm -rf "$WORK/store"
DISK=$WORK/output/qcow2/disk.qcow2
[ -f "$DISK" ] || die "bootc-image-builder made no disk"

# --- 3. First boot --------------------------------------------------------------
cp "$OVMF_VARS" "$WORK/vars.fd"
: > "$SERIAL"
log "first boot"
qemu-system-x86_64 \
  -machine q35,accel=kvm -cpu host -smp "${BAKE_CPUS:-4}" -m "${BAKE_MEM:-8G}" \
  -drive if=pflash,format=raw,readonly=on,file="$OVMF_CODE" \
  -drive if=pflash,format=raw,file="$WORK/vars.fd" \
  -drive file="$DISK",if=none,id=nvme0,format=qcow2 -device nvme,drive=nvme0,serial=bootible0 \
  -netdev user,id=n0,hostfwd=tcp:127.0.0.1:"$SSH_PORT"-:22 -device virtio-net-pci,netdev=n0 \
  -vga virtio -display none -serial file:"$SERIAL" > "$WORK/qemu.log" 2>&1 &
QEMU_PID=$!

SSH=(ssh -i "$KEY" -p "$SSH_PORT" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null
     -o ConnectTimeout=5 -o ServerAliveInterval=15 -o LogLevel=ERROR deck@127.0.0.1)
vm() { "${SSH[@]}" "$@"; }
vm_root() { vm "echo bootible-test | sudo -S -p '' $*"; }
qemu_alive() { [ -n "$QEMU_PID" ] && kill -0 "$QEMU_PID" 2>/dev/null; }

end=$((SECONDS + 900))
until vm true 2>/dev/null; do
  ((SECONDS < end)) || die "no SSH within 15 minutes of first boot (see serial.log)"
  qemu_alive || die "the VM stopped during first boot"
  sleep 5
done
log "SSH is up; waiting for first-boot jobs"
# is-system-running --wait returns once boot settles; "degraded" is fine for a VM
# with no GPU for the game session.
state=$(vm "timeout 1200 systemctl is-system-running --wait" 2>/dev/null || true)
log "system state: ${state:-unknown}"
vm "systemctl --failed --no-legend --plain" || true

osr=$(vm cat /etc/os-release)
VERSION_ID=$(sed -n 's/^VERSION_ID=//p' <<<"$osr" | tr -d '"')
vm systemctl is-active --quiet sshd || die "sshd is not active"
vm_root true || die "deck can't use sudo with the test password"
log "booted Bazzite $VERSION_ID"

vm_root systemctl poweroff || true
for _ in $(seq 60); do qemu_alive || break; sleep 3; done
qemu_alive && die "the VM did not power off"
QEMU_PID=

# --- 4. Compress ----------------------------------------------------------------
QCOW2=$WORK/$TARGET-$TAG.qcow2
log "compressing to $(basename "$QCOW2")"
qemu-img convert -O qcow2 -c -o compression_type=zstd "$DISK" "$QCOW2"
rm -rf "$WORK/output" "$WORK/store"
SHA256=$(sha256sum "$QCOW2" | cut -d' ' -f1)
cat > "$WORK/bake.env" <<EOF
VERSION=$TAG
BUILD_ID=$VERSION_ID
BRANCH=stable
QCOW2=$QCOW2
SHA256=$SHA256
SOURCE_NAME=$IMAGE
SOURCE_URL=https://$REPO
SOURCE_SHA256=${DIGEST#sha256:}
EOF
log "done: $(du -h "$QCOW2" | cut -f1) sha256 $SHA256"
