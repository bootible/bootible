#!/usr/bin/env bash
# Runs one program inside a handheld Linux system's own userland: its glibc, its
# libraries, its fonts. The program comes from the packaged app, mounted at the
# same path; nothing is installed into the system for it.
#
#   BOOTIBLE_SYSTEM_IMAGE=<image> BOOTIBLE_SYSTEM_APP=<app folder> in-system.sh <program> [args...]
#
# test/matrix/hosts/smoke.mts starts the app through this (BOOTIBLE_SMOKE_WRAP).
# The container shares the host's network, so the test reaches the app's
# DevTools port and the app reaches the stand-in account service, and the host's
# /tmp, so it sees the test's throwaway profile and the X server's socket. The
# display server is the runner's Xvfb: a handheld brings its own, and the app
# only needs one to draw on. Runs as the runner's own user, as a person would.
set -euo pipefail

: "${BOOTIBLE_SYSTEM_IMAGE:?set BOOTIBLE_SYSTEM_IMAGE to the container image of the system}"
: "${BOOTIBLE_SYSTEM_APP:?set BOOTIBLE_SYSTEM_APP to the packaged app folder}"
app=$(realpath "$BOOTIBLE_SYSTEM_APP")
home=/tmp/bootible-system-home
mkdir -p "$home"

args=(
  --rm --init --network host --ipc host
  --user "$(id -u):$(id -g)"
  --volume /tmp:/tmp
  --volume "$app:$app:ro"
  --workdir /tmp
  --env HOME="$home"
)
# What the test hands the app: where the stand-in service is, which screen to
# open, its temp folder, Node mode for the writer, and the display.
for name in BOOTIBLE_VIEW BOOTIBLE_API_BASE BOOTIBLE_TEST_IN_FRONT TEMP TMP ELECTRON_RUN_AS_NODE DISPLAY XAUTHORITY; do
  if [ -n "${!name+x}" ]; then args+=(--env "$name"); fi
done

exec docker run "${args[@]}" "$BOOTIBLE_SYSTEM_IMAGE" "$@"
