#!/bin/bash
# Build cabextract for the Linux this runs on, into packages/app/vendor/cabextract/.
#
# The Linux writer uses it to unpack the WiFi driver Microsoft publishes as a .cab
# (linux-writer-runner.ts): most Linux desktops have nothing that can. It is
# cabextract's released source, unmodified, checked against its SHA-256 before it is
# built. cabextract is GPLv3+, so its licence and the exact source it was built from
# ship beside it in the app (electron-builder.yml, linux.extraResources).
set -euo pipefail

VERSION=1.12
SHA256=8f39ad5f9c076b9c62c67dea4f8649e75dcc16899a2d8122ca32ba68262cb713
TARBALL="cabextract-$VERSION.tar.gz"

case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) ARCH=x64 ;;
  Linux/aarch64) ARCH=arm64 ;;
  *) echo "Only Linux needs cabextract: this is $(uname -s) $(uname -m)" >&2; exit 2 ;;
esac

VENDOR="$(cd "$(dirname "$0")/.." && pwd)/vendor/cabextract"
OUT="$VENDOR/linux-$ARCH"
SOURCE="$VENDOR/source"

if [ -x "$OUT/cabextract" ] && [ -f "$SOURCE/$TARBALL" ] &&
  "$OUT/cabextract" --version | grep -q "$VERSION"; then
  echo "cabextract $VERSION for $ARCH is already built."
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Its own site, then MacPorts' copy of the same file: the site turns some build
# machines away. The SHA-256 below decides whether either is the right file.
curl -fsSL --retry 3 -o "$WORK/$TARBALL" "https://www.cabextract.org.uk/$TARBALL" ||
  curl -fsSL --retry 3 -o "$WORK/$TARBALL" "https://distfiles.macports.org/cabextract/$TARBALL"
echo "$SHA256  $WORK/$TARBALL" | sha256sum -c -
tar -xzf "$WORK/$TARBALL" -C "$WORK"

cd "$WORK/cabextract-$VERSION"
# Static, so it runs whatever C library the person's system has.
./configure CFLAGS="-O2" LDFLAGS="-static" >/dev/null
make -j"$(nproc)" cabextract >/dev/null

mkdir -p "$OUT" "$SOURCE"
cp cabextract "$OUT/cabextract"
strip "$OUT/cabextract"
cp COPYING "$SOURCE/"
cp "$WORK/$TARBALL" "$SOURCE/"
cat >"$SOURCE/README.txt" <<EOF
cabextract $VERSION (https://www.cabextract.org.uk), built unmodified from
$TARBALL, which is beside this file, with:

  ./configure LDFLAGS="-static"

bootible runs it to unpack the WiFi driver that goes on a Windows USB drive.
cabextract is free software under the GNU General Public License, version 3 or
later; see COPYING for its terms.
EOF

if readelf -l "$OUT/cabextract" | grep -q INTERP; then
  echo "cabextract is not static, so it may not run on another Linux." >&2
  exit 1
fi
"$OUT/cabextract" --version
