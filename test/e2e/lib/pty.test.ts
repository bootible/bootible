import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEEDER_PY, feedInput, readFeed } from "./pty.mts";

// The feeder needs Python's pty module, which Windows lacks; CI runs this on Linux.
const python = process.platform === "win32" ? null : ["python3", "python"].find((p) => spawnSync(p, ["-c", "import pty"]).status === 0);

describe("readFeed", () => {
  it("reads the last counts and exit code", () => {
    const out = "noise\nASKED={\"sudo\": 1}\nEXIT=3\nASKED={\"sudo\": 2, \"key\": 1}\nEXIT=0\n";
    expect(readFeed(out)).toEqual({ asked: { sudo: 2, key: 1 }, exit: 0 });
  });
  it("is null where the feeder never finished", () => {
    expect(readFeed("Connection reset by peer")).toEqual({ asked: null, exit: null });
  });
});

describe.skipIf(!python)("the feeder", () => {
  it("answers questions asked on the terminal and on stdin, and passes the exit code on", () => {
    const dir = mkdtempSync(join(tmpdir(), "bootible-feed-"));
    const feeder = join(dir, "feed.py");
    const script = join(dir, "asks.sh");
    const got = join(dir, "got");
    writeFileSync(feeder, FEEDER_PY);
    // Asks the way the Deck script does: a key read from /dev/tty, a password
    // read from /dev/tty with no echo (sudo's question), a password read from
    // stdin with no echo (Sunshine's), and a key to close.
    writeFileSync(
      script,
      [
        "set -eu",
        "printf 'type the letter Y to go on\\n'",
        "IFS= read -r -s -n 1 k < /dev/tty",
        "printf '[sudo] password for deck: ' > /dev/tty",
        "IFS= read -r -s p < /dev/tty",
        "printf '\\nSunshine password for deck: '",
        "read -rs s; echo",
        `printf '%s|%s|%s\\n' "$k" "$p" "$s" > ${JSON.stringify(got)}`,
        "printf 'Press any key to close.\\n'",
        "IFS= read -r -s -n 1 c < /dev/tty",
        "exit 7",
      ].join("\n"),
    );
    const r = spawnSync(python as string, [feeder], {
      input: feedInput({
        argv: ["bash", script],
        timeoutSec: 30,
        answers: [
          { name: "key", match: "type the letter Y", reply: "y" },
          { name: "sudo", match: "\\[sudo\\] password for [^:\\r\\n]*: ?", reply: "vm-pass\n" },
          { name: "sunshine", match: "Sunshine password for [^:\\r\\n]*: ", reply: "sun-pass\n" },
          { name: "close", match: "Press any key to close\\.", reply: "x" },
        ],
      }),
      encoding: "utf8",
      timeout: 40_000,
    });
    expect(readFileSync(got, "utf8").trim()).toBe("y|vm-pass|sun-pass");
    expect(readFeed(r.stdout)).toEqual({ asked: { key: 1, sudo: 1, sunshine: 1, close: 1 }, exit: 7 });
    // No echo: neither password shows in what the script printed.
    expect(r.stdout).not.toContain("vm-pass");
    expect(r.stdout).not.toContain("sun-pass");
  });
});
