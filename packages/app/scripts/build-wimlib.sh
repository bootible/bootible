#!/bin/bash
# Build wimlib-imagex for the Mac or Linux this runs on, into packages/app/vendor/wimlib/.
#
# The Mac and Linux writers use it to split the Windows install image onto a FAT32 stick
# (src/main/windows-media.ts), as DISM does on Windows. It is wimlib's released
# source, unmodified, checked against its SHA-256 before it is built. wimlib-imagex
# is GPLv3+, so its licence and the exact source it was built from ship beside it
# in the app (electron-builder.yml, extraResources under mac and linux).
#
# Usage: build-wimlib.sh [arm64|x64]   (default: this computer's architecture;
# only a Mac can build for the other one)
set -euo pipefail

VERSION=1.14.5
SHA256=84221a3abd5b91228f15f8e6065c335a336237b5738197b75bf419eea561a194
TARBALL="wimlib-$VERSION.tar.gz"

case "${1:-$(uname -m)}" in
  arm64 | aarch64) ARCH=arm64; CLANG_ARCH=arm64 ;;
  x64 | x86_64) ARCH=x64; CLANG_ARCH=x86_64 ;;
  *) echo "Unknown architecture: ${1:-$(uname -m)}" >&2; exit 2 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENDOR="$ROOT/vendor/wimlib"
OS="$(uname -s)"
case "$OS" in
  Darwin) OUT="$VENDOR/darwin-$ARCH" ;;
  Linux) OUT="$VENDOR/linux-$ARCH" ;;
  *) echo "wimlib is built on a Mac or Linux, not $OS" >&2; exit 2 ;;
esac
SOURCE="$VENDOR/source"

if [ -x "$OUT/wimlib-imagex" ] && [ -f "$SOURCE/$TARBALL" ] &&
  "$OUT/wimlib-imagex" --version | grep -q "wimlib $VERSION"; then
  echo "wimlib $VERSION for $ARCH is already built."
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Its own site, then MacPorts' copy of the same file: the site turns some build
# machines away. The SHA-256 below decides whether either is the right file.
curl -fsSL --retry 3 -o "$WORK/$TARBALL" "https://wimlib.net/downloads/$TARBALL" ||
  curl -fsSL --retry 3 -o "$WORK/$TARBALL" "https://distfiles.macports.org/wimlib/$TARBALL"
echo "$SHA256  $WORK/$TARBALL" | shasum -a 256 -c -
tar -xzf "$WORK/$TARBALL" -C "$WORK"

cd "$WORK/wimlib-$VERSION"
HOST=()
if [ "$OS" = Darwin ]; then
  # Cross-compile only when building for the other architecture.
  if [ "$CLANG_ARCH" != "$(uname -m)" ]; then HOST=(--host="$CLANG_ARCH-apple-darwin"); fi
  TOOLCHAIN=(CC="clang -arch $CLANG_ARCH" CFLAGS="-O2 -mmacosx-version-min=11.0")
  LINK=()
  JOBS="$(sysctl -n hw.ncpu)"
else
  TOOLCHAIN=(CFLAGS="-O2")
  # Static, so it runs whatever C library the person's system has.
  LINK=(LDFLAGS=-all-static)
  JOBS="$(nproc)"
fi
# No FUSE (mounting) and no NTFS-3G (NTFS volumes): bootible needs neither, and
# without them wimlib-imagex needs nothing but the system's own libraries.
# (macOS's bash 3.2 calls an empty array unbound under set -u, hence the +.)
./configure \
  ${HOST[@]+"${HOST[@]}"} \
  --without-fuse \
  --without-ntfs-3g \
  --disable-shared \
  --enable-static \
  "${TOOLCHAIN[@]}" >/dev/null
make -j"$JOBS" ${LINK[@]+"${LINK[@]}"} wimlib-imagex >/dev/null

mkdir -p "$OUT" "$SOURCE"
cp wimlib-imagex "$OUT/wimlib-imagex"
strip "$OUT/wimlib-imagex"
cp COPYING COPYING.GPLv3 COPYING.LGPL "$SOURCE/"
cp "$WORK/$TARBALL" "$SOURCE/"
cat >"$SOURCE/README.txt" <<EOF
wimlib-imagex is wimlib $VERSION (https://wimlib.net), built unmodified from
$TARBALL, which is beside this file, with:

  ./configure --without-fuse --without-ntfs-3g --disable-shared --enable-static

bootible runs it to split the Windows install image onto a USB drive. wimlib is
free software under the GNU General Public License, version 3 or later
(COPYING.GPLv3); see COPYING for its terms.
EOF

# It must need nothing the person's computer may not have: only macOS's own
# libraries on a Mac, and none at all on Linux.
if [ "$OS" = Linux ]; then
  if readelf -l "$OUT/wimlib-imagex" | grep -q INTERP; then
    echo "wimlib-imagex is not static, so it may not run on another Linux." >&2
    exit 1
  fi
elif otool -L "$OUT/wimlib-imagex" | tail -n +2 | grep -v -E '^\s+/usr/lib/|^\s+/System/'; then
  echo "wimlib-imagex links a library macOS doesn't have." >&2
  exit 1
fi
# An Intel Mac can't run an arm64 build (Apple Silicon runs an x64 one through
# Rosetta), so there its architecture is checked in place of running it.
if [ "$OS" = Darwin ] && [ "$ARCH" = arm64 ] && [ "$(uname -m)" != arm64 ]; then
  lipo -archs "$OUT/wimlib-imagex" | grep -qx arm64
  echo "wimlib $VERSION for arm64, built on an Intel Mac so not run here"
else
  "$OUT/wimlib-imagex" --version | head -1
fi
