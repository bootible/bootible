# What a handheld Linux system gives the packaged app: run inside the system by
# in-system.sh, as
#   in-system.sh sh -c "$(cat test/matrix/distros/check.sh)" check <app folder>
# Fails when the app's programs need a library the system doesn't have (or a
# newer glibc than it has), or when the system has no fonts to draw text with.
# FUSE, which only the AppImage needs, is reported here and tested by appimage.sh.
app=$1
problems=0

if [ -r /etc/os-release ]; then . /etc/os-release; else . /usr/lib/os-release; fi
echo "system: ${PRETTY_NAME:-$NAME} (ID=${ID:-?} VERSION_ID=${VERSION_ID:-none} BUILD_ID=${BUILD_ID:-none})"
echo "glibc: $(ldd --version 2>&1 | head -n 1)"

missing=$(for f in "$app/bootible" "$app"/*.so "$app"/*.so.*; do
  [ -f "$f" ] && ldd "$f" 2>&1 | grep -E 'not found' | sed "s|^|$(basename "$f"): |"
done | sed 's/[[:space:]]\+/ /g' | sort -u)
if [ -n "$missing" ]; then
  echo "FAIL libraries the app needs and the system lacks:"
  echo "$missing" | sed 's/^/  /'
  problems=1
else
  echo "ok   every library the app's programs link to is on the system"
fi

if command -v fc-list > /dev/null 2>&1; then
  fonts=$(fc-list 2>/dev/null | wc -l)
else
  fonts=$(find /usr/share/fonts -type f \( -name '*.tt[fc]' -o -name '*.otf' -o -name '*.pcf*' \) 2>/dev/null | wc -l)
fi
if [ "$fonts" -gt 0 ]; then
  echo "ok   $fonts fonts installed"
else
  echo "FAIL no fonts installed, so the app has nothing to draw its text with"
  problems=1
fi

fuse2=$(for d in /usr/lib /usr/lib64 /usr/lib/x86_64-linux-gnu /lib /lib64; do ls "$d"/libfuse.so.2* 2>/dev/null; done | head -n 1)
echo "info libfuse.so.2 (FUSE 2, for AppImages): ${fuse2:-not installed}"
for tool in fusermount fusermount3; do
  path=$(command -v "$tool" 2>/dev/null || true)
  echo "info $tool: ${path:-not installed}"
done

# The USB writer names any of these that is missing before it writes anything
# (linux-disk-writer.ts, missingTools).
for tool in pkexec dd wipefs blockdev partx lsblk mount umount cp find cmp sync mkfs.vfat mkfs.exfat udisksctl findmnt; do
  command -v "$tool" > /dev/null 2>&1 || [ -x "/usr/sbin/$tool" ] || echo "info the USB writer needs $tool: not installed"
done

exit "$problems"
