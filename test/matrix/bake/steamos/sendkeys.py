"""Type into a QEMU VM through its monitor socket, one `sendkey` per character.

Usage: sendkeys.py <monitor socket> [text ...] [--enter] [--key <combo>]
Arguments run in order, so `--key ctrl-alt-t` then text types after the shortcut.
"""
import socket
import sys
import time

PLAIN = {" ": "spc", "-": "minus", "=": "equal", ".": "dot", "/": "slash", ",": "comma",
         ";": "semicolon", "'": "apostrophe", "\\": "backslash", "[": "bracket_left",
         "]": "bracket_right", "`": "grave_accent"}
SHIFTED = {"|": "backslash", ":": "semicolon", '"': "apostrophe", "_": "minus", "+": "equal",
           "~": "grave_accent", "<": "comma", ">": "dot", "?": "slash", "!": "1", "@": "2",
           "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
           "{": "bracket_left", "}": "bracket_right"}


def keys(text):
    for ch in text:
        if ch.isascii() and ch.isalpha():
            yield ("shift-" + ch.lower()) if ch.isupper() else ch
        elif ch.isascii() and ch.isdigit():
            yield ch
        elif ch in PLAIN:
            yield PLAIN[ch]
        elif ch in SHIFTED:
            yield "shift-" + SHIFTED[ch]
        else:
            raise SystemExit(f"sendkeys: no key for {ch!r}")


def main(argv):
    if len(argv) < 2:
        raise SystemExit(__doc__)
    seq = []
    args = argv[2:]
    i = 0
    while i < len(args):
        if args[i] == "--key":
            seq.append(args[i + 1])
            i += 2
        elif args[i] == "--enter":
            seq.append("ret")
            i += 1
        else:
            seq.extend(keys(args[i]))
            i += 1
    with socket.socket(socket.AF_UNIX) as s:
        s.connect(argv[1])
        for k in seq:
            s.sendall(f"sendkey {k}\n".encode())
            time.sleep(0.06)
        time.sleep(0.3)


if __name__ == "__main__":
    main(sys.argv)
