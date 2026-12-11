#!/bin/bash
# Bake a SteamOS test VM from Valve's repair image.
#
#   bake.sh <channel> <repair.img> <ssh private key> <work dir>
#
# 1. Boots the repair image in QEMU/KVM with a blank NVMe disk, opens a terminal
#    through the QEMU monitor and starts setup.sh, which reimages the disk with
#    Valve's own installer and turns SSH on with the test key.
# 2. Boots the installed OS, switches it to the channel's branch and runs
#    SteamOS's own updater until no update is offered.
# 3. Compresses the disk to <work dir>/steamos-<channel>-<version>.qcow2 and
#    writes <work dir>/bake.env (VERSION, BUILD_ID, BRANCH, QCOW2, SHA256).
#
# Runs on an ubuntu GitHub runner and in a local Linux or WSL shell with KVM.
# Needs: qemu-system-x86_64, qemu-img, OVMF, python3, ssh, curl.
# BAKE_DELETE_SOURCE=1 deletes the repair image once it is installed, to save disk.
set -euo pipefail

usage() { echo "usage: bake.sh <stable> <repair.img> <ssh private key> <work dir>" >&2; exit 2; }
[ $# -eq 4 ] || usage
CHANNEL=$1 REPAIR=$(realpath "$2") KEY=$(realpath "$3") WORK=$4
HERE=$(cd "$(dirname "$0")" && pwd)
SSH_PORT=${SSH_PORT:-2222}
HTTP_PORT=8000 # setup.sh fetches key.pub from this port; keep them in step

# Valve's update branch for each channel. Only stable has been checked end to
# end; add the others once a bake has proved them.
case "$CHANNEL" in
  stable) BRANCH=rel ;;
  *) echo "bake.sh: channel '$CHANNEL' has no verified branch yet" >&2; exit 2 ;;
esac

log() { echo "[bake $(date -u +%H:%M:%S)] $*"; }
die() { log "FAILED: $*"; shot fail; exit 1; }

[ -w /dev/kvm ] || { echo "bake.sh: /dev/kvm is missing or not writable" >&2; exit 1; }
OVMF_CODE='' OVMF_VARS=''
for d in /usr/share/OVMF /usr/share/edk2/ovmf /usr/share/edk2/x64; do
  for s in _4M ""; do
    if [ -f "$d/OVMF_CODE$s.fd" ] && [ -f "$d/OVMF_VARS$s.fd" ]; then
      OVMF_CODE=$d/OVMF_CODE$s.fd OVMF_VARS=$d/OVMF_VARS$s.fd; break 2
    fi
  done
done
[ -n "$OVMF_CODE" ] || { echo "bake.sh: OVMF firmware not found" >&2; exit 1; }

mkdir -p "$WORK/www"
WORK=$(realpath "$WORK")
MON=$WORK/mon.sock SERIAL=$WORK/serial.log
QEMU_PID='' HTTP_PID=''

cleanup() {
  [ -n "$QEMU_PID" ] && kill "$QEMU_PID" 2>/dev/null || true
  [ -n "$HTTP_PID" ] && kill "$HTTP_PID" 2>/dev/null || true
}
trap cleanup EXIT

monitor() { python3 - "$MON" "$1" <<'PY'
import socket, sys, time
s = socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall((sys.argv[2] + "\n").encode()); time.sleep(0.5)
PY
}
# A screenshot of the VM's display, kept with the logs when a step fails.
shot() { [ -S "$MON" ] && [ -n "$QEMU_PID" ] && kill -0 "$QEMU_PID" 2>/dev/null \
  && monitor "screendump $WORK/$1-$(date -u +%H%M%S).png -f png" || true; }

qemu_alive() { [ -n "$QEMU_PID" ] && kill -0 "$QEMU_PID" 2>/dev/null; }
wait_qemu_exit() { # <seconds>
  local end=$((SECONDS + $1))
  while qemu_alive; do
    ((SECONDS < end)) || return 1
    sleep 5
  done
  QEMU_PID=
}

# start_vm <name> <extra qemu args...>
start_vm() {
  local name=$1; shift
  rm -f "$MON"
  : > "$SERIAL"
  log "booting $name"
  qemu-system-x86_64 \
    -machine q35,accel=kvm -cpu host -smp "${BAKE_CPUS:-4}" -m "${BAKE_MEM:-8G}" \
    -drive if=pflash,format=raw,readonly=on,file="$OVMF_CODE" \
    -drive if=pflash,format=raw,file="$WORK/vars.fd" \
    -netdev user,id=n0,hostfwd=tcp:127.0.0.1:"$SSH_PORT"-:22 -device virtio-net-pci,netdev=n0 \
    -vga virtio -display none \
    -monitor unix:"$MON",server,nowait \
    -serial file:"$SERIAL" \
    "$@" > "$WORK/qemu-$name.log" 2>&1 &
  QEMU_PID=$!
  for _ in $(seq 30); do [ -S "$MON" ] && return 0; qemu_alive || break; sleep 1; done
  die "QEMU did not start (see qemu-$name.log)"
}

SSH=(ssh -i "$KEY" -p "$SSH_PORT" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null
     -o ConnectTimeout=5 -o ServerAliveInterval=15 -o LogLevel=ERROR deck@127.0.0.1)
vm() { "${SSH[@]}" "$@"; }
# Runs a command on the VM as root. deck's password is set by setup.sh.
vm_root() { vm "echo bootible-test | sudo -S -p '' $*"; }
wait_ssh() { # <seconds>
  local end=$((SECONDS + $1))
  until vm true 2>/dev/null; do
    ((SECONDS < end)) || die "no SSH after $1 s"
    qemu_alive || die "the VM stopped while waiting for SSH"
    sleep 5
  done
}

# --- 1. Install from the repair image -----------------------------------------
cp "$OVMF_VARS" "$WORK/vars.fd"
rm -f "$WORK/usb.qcow2" "$WORK/target.qcow2"
qemu-img create -q -f qcow2 -F raw -b "$REPAIR" "$WORK/usb.qcow2"
qemu-img create -q -f qcow2 "$WORK/target.qcow2" 64G
cp "$HERE/setup.sh" "$WORK/www/setup.sh"
ssh-keygen -y -f "$KEY" > "$WORK/www/key.pub"
(cd "$WORK/www" && exec python3 -m http.server "$HTTP_PORT" --bind 127.0.0.1) > "$WORK/http.log" 2>&1 &
HTTP_PID=$!

start_vm repair \
  -drive id=usb,if=none,format=qcow2,file="$WORK/usb.qcow2" \
  -device qemu-xhci -device usb-storage,drive=usb,bootindex=0 \
  -drive id=nvme,if=none,format=qcow2,file="$WORK/target.qcow2" \
  -device nvme,drive=nvme,serial=bootible0

# The repair image boots to a desktop with no serial console, so there is no
# signal for "ready". Open a terminal and type the start command, then retry
# until setup.sh reports in on the serial port.
sleep "${BAKE_DESKTOP_WAIT:-90}"
started=
for attempt in 1 2 3 4 5 6; do
  log "starting setup (attempt $attempt)"
  python3 "$HERE/sendkeys.py" "$MON" --key ctrl-alt-t
  sleep 10
  python3 "$HERE/sendkeys.py" "$MON" "curl -fsS 10.0.2.2:$HTTP_PORT/setup.sh | sudo bash" --enter
  for _ in $(seq 12); do
    grep -aq "BOOTIBLE-SETUP start" "$SERIAL" && { started=1; break 2; }
    qemu_alive || die "the repair VM stopped before setup started"
    sleep 5
  done
  shot "no-start-$attempt"
done
[ -n "$started" ] || die "setup.sh never started"
log "setup started; installing"
wait_qemu_exit 1800 || die "the install did not finish within 30 minutes"
grep -aE "BOOTIBLE-SETUP|VERSION_ID|BUILD_ID" "$SERIAL" || true
grep -aq "BOOTIBLE-SETUP configured" "$SERIAL" || die "setup did not finish (see serial.log)"
kill "$HTTP_PID" 2>/dev/null || true; HTTP_PID=
rm -f "$WORK/usb.qcow2"
[ "${BAKE_DELETE_SOURCE:-0}" = 1 ] && rm -f "$REPAIR"

# --- 2. Update to the newest build on the channel -----------------------------
start_vm installed \
  -drive id=nvme,if=none,format=qcow2,file="$WORK/target.qcow2" \
  -device nvme,drive=nvme,serial=bootible0,bootindex=0
wait_ssh 600
log "installed: $(vm 'grep -E "^(VERSION_ID|BUILD_ID)=" /etc/os-release | tr "\n" " "')"
vm_root steamos-select-branch "$BRANCH"

reboot_vm() {
  vm_root systemctl reboot || true
  sleep 20
  wait_ssh 600
}
current=
for round in 1 2 3 4; do
  log "update round $round"
  rc=0
  out=$(vm_root steamos-update 2>&1) || rc=$?
  printf '%s\n' "$out" | tail -n 15
  # steamos-update exits 7 when there is nothing to install.
  if [ "$rc" = 7 ] || grep -qi "no update available" <<<"$out"; then current=1; break; fi
  [ "$rc" = 0 ] || die "steamos-update exited $rc"
  reboot_vm
done
[ -n "$current" ] || die "still offered updates after 4 rounds"

osr=$(vm cat /etc/os-release)
VERSION=$(sed -n 's/^VERSION_ID=//p' <<<"$osr" | tr -d '"')
BUILD_ID=$(sed -n 's/^BUILD_ID=//p' <<<"$osr" | tr -d '"')
on_branch=$(vm steamos-select-branch -c 2>/dev/null || true)
[ -n "$VERSION" ] || die "no VERSION_ID in /etc/os-release"
[ "$on_branch" = "$BRANCH" ] || die "on branch '$on_branch', expected '$BRANCH'"
vm systemctl is-active --quiet sshd || die "sshd is not active"
log "reached SteamOS $VERSION ($BUILD_ID) on $BRANCH"

vm_root systemctl poweroff || true
wait_qemu_exit 180 || die "the VM did not power off"

# --- 3. Compress --------------------------------------------------------------
QCOW2=$WORK/steamos-$CHANNEL-$VERSION.qcow2
log "compressing to $(basename "$QCOW2")"
qemu-img convert -O qcow2 -c -o compression_type=zstd "$WORK/target.qcow2" "$QCOW2"
rm -f "$WORK/target.qcow2"
SHA256=$(sha256sum "$QCOW2" | cut -d' ' -f1)
cat > "$WORK/bake.env" <<EOF
VERSION=$VERSION
BUILD_ID=$BUILD_ID
BRANCH=$BRANCH
QCOW2=$QCOW2
SHA256=$SHA256
EOF
log "done: $(du -h "$QCOW2" | cut -f1) sha256 $SHA256"
