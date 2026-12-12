#!/usr/bin/env bash
# Starts the AppImage itself, the file a person downloads, inside a handheld
# Linux system's userland: the AppImage mounts itself with the system's FUSE
# library, then its Electron runs in Node mode and prints its version.
#
#   appimage.sh <system image> <AppImage>
#
# The container gets /dev/fuse and the right to mount, and runs as root so the
# mount doesn't depend on a setuid fusermount surviving the trip into a
# container (check.sh reports whether the system ships one). Results:
#   exit 0  the AppImage started
#   exit 1  it can't start on this system (for example no libfuse.so.2)
#   exit 3  the container couldn't mount it, which says nothing about the system
set -uo pipefail

[ $# -eq 2 ] || { echo "usage: appimage.sh <system image> <AppImage>" >&2; exit 2; }
image=$1
appimage=$(realpath "$2")

out=$(docker run --rm --init \
  --device /dev/fuse --cap-add SYS_ADMIN --security-opt apparmor=unconfined \
  --volume "$appimage:/opt/bootible.AppImage:ro" \
  --env ELECTRON_RUN_AS_NODE=1 \
  "$image" /opt/bootible.AppImage -e 'console.log("electron " + process.versions.electron)' 2>&1)
rc=$?
echo "$out"

if [ "$rc" -eq 0 ] && grep -q '^electron ' <<<"$out"; then
  echo "ok   the AppImage mounted and started ($(grep '^electron ' <<<"$out"))"
  exit 0
fi
if grep -q 'libfuse\.so\.2' <<<"$out"; then
  echo "FAIL the AppImage needs libfuse.so.2 (FUSE 2), which this system doesn't ship"
  exit 1
fi
if grep -qiE 'cannot mount|fuse: |fusermount' <<<"$out"; then
  echo "SKIP the container couldn't mount the AppImage (exit $rc); this says nothing about the system"
  exit 3
fi
echo "FAIL the AppImage did not start (exit $rc)"
exit 1
