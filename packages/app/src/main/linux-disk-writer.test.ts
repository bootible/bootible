import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deckProvisionMediaPlan, deckReimageMediaPlan, type MediaPlan } from "@bootible/core";
import { describe, expect, it } from "vitest";
import {
  CANCELLED_ERASED,
  CANCELLED_UNTOUCHED,
  copyList,
  missingTools,
  NOTHING_WRITTEN,
  partitionNode,
  patchDisk,
  rootFailure,
  rootScript,
  sq,
  writePlanToLinuxDisk,
} from "./linux-disk-writer";
import type { VolumeDir } from "./volume-files";
import { WriteCancelled } from "./writer-monitor";

const provision = (): MediaPlan => ({ ...deckProvisionMediaPlan({}), table: "new-gpt" });

describe("patchDisk", () => {
  it("keeps writes, and reads them back over zeros", () => {
    const disk = patchDisk({ sectors: 2048n, sectorSize: 512 });
    disk.write(512, Uint8Array.from([1, 2, 3]));
    disk.write(513, Uint8Array.from([9]));
    expect([...disk.read(511, 5)]).toEqual([0, 1, 9, 3, 0]);
    expect(disk.patches).toHaveLength(2);
  });

  it("drops a write that only repeats the base image, and keeps one that changes it", () => {
    const base = join(mkdtempSync(join(tmpdir(), "bootible-patch-")), "base.img");
    writeFileSync(base, Buffer.alloc(4096, 7));
    const disk = patchDisk({ sectors: 2048n, sectorSize: 512, base });
    disk.write(0, Buffer.alloc(4096, 7));
    expect(disk.patches).toEqual([]);
    disk.write(512, Buffer.alloc(512, 1));
    expect(disk.patches).toHaveLength(1);
    // Repeating the changed sector is no longer a repeat of the base.
    disk.write(512, Buffer.alloc(512, 7));
    expect(disk.patches).toHaveLength(2);
    expect([...disk.read(1023, 2)]).toEqual([7, 7]);
    disk.close();
  });

  it("keeps a write that runs past the end of the base image, where the stick's contents are unknown", () => {
    const base = join(mkdtempSync(join(tmpdir(), "bootible-patch-")), "base.img");
    writeFileSync(base, Buffer.alloc(1000, 7));
    const disk = patchDisk({ sectors: 2048n, sectorSize: 512, base });
    disk.write(512, Buffer.concat([Buffer.alloc(488, 7), Buffer.alloc(24, 0)]));
    expect(disk.patches).toHaveLength(1);
    disk.close();
  });
});

describe("partitionNode", () => {
  it("adds a p after a name that ends in a digit", () => {
    expect(partitionNode("/dev/sdb", 2)).toBe("/dev/sdb2");
    expect(partitionNode("/dev/loop7", 1)).toBe("/dev/loop7p1");
    expect(partitionNode("/dev/nvme0n1", 1)).toBe("/dev/nvme0n1p1");
    expect(partitionNode("/dev/mmcblk0", 3)).toBe("/dev/mmcblk0p3");
  });
});

describe("rootScript", () => {
  const script = rootScript({
    plan: provision(),
    device: "/dev/sdb",
    diskseq: 14,
    size512: "250069680",
    patches: [{ file: "/tmp/w it's/patch-0.bin", offset: 1024 }],
    partitionIndex: 1,
    staging: "/tmp/w it's/files",
    cancelFile: "/tmp/w it's/run.cancel",
    eraseFromPct: 47,
  });

  it("checks the stick is still the one chosen before it writes anything", () => {
    const check = script.indexOf("/sys/block/sdb/diskseq");
    expect(check).toBeGreaterThan(0);
    expect(script).toContain(`[ "$(cat /sys/block/sdb/size)" = '250069680' ]`);
    expect(check).toBeLessThan(script.indexOf("wipefs --all"));
    expect(script).toContain(`exit ${NOTHING_WRITTEN}`);
  });

  it("quotes every path it was given", () => {
    expect(script).toContain(
      `dd if='/tmp/w it'\\''s/patch-0.bin' of="$DEV" bs=512 seek=2 status=none`,
    );
    expect(script).toContain(`cp -r '/tmp/w it'\\''s/files'/. "$MNT"/`);
  });

  it("makes the plan's file system on the plan's partition, with its label", () => {
    expect(script).toContain("PART='/dev/sdb1'");
    expect(script).toContain(`'mkfs.exfat' '-L' 'BOOTIBLE' "$PART"`);
  });

  it("writes the base image in pieces and reports each one", () => {
    const withBase = rootScript({
      plan: deckReimageMediaPlan({}),
      device: "/dev/loop3",
      diskseq: null,
      size512: "2097152",
      base: { path: "/home/deck/steamos.img", bytes: 3_000_000_000 },
      patches: [],
      partitionIndex: 9,
      staging: "/tmp/files",
      cancelFile: "/tmp/run.cancel",
      eraseFromPct: 47,
    });
    expect(withBase).toContain("TOTAL=3000000000");
    expect(withBase).toContain(
      `say $((47 + done_bytes * 43 / TOTAL)) "Writing SteamOS to the USB drive: $(gb_of "$done_bytes" "$TOTAL")"`,
    );
    expect(withBase).toContain("PART='/dev/loop3p9'");
    expect(withBase).not.toContain("diskseq");
  });

  it("opens no file of the person's to write to, because systems refuse root that in /tmp", () => {
    expect(script).not.toContain(">>");
    expect(script).toContain("exec 3>&1 >/dev/null");
    expect(script).toMatch(/say\(\) \{ printf .* >&3; \}/);
  });

  it("looks for a cancel before it erases, and again before every step after that", () => {
    expect(script).toContain(`CANCEL='/tmp/w it'\\''s/run.cancel'`);
    const erase = script.indexOf("wipefs --all");
    const before = script.lastIndexOf(`quit_if_cancelled ${CANCELLED_UNTOUCHED}\n`, erase);
    expect(before).toBeGreaterThan(script.indexOf("umount"));
    expect(script.indexOf(`quit_if_cancelled ${CANCELLED_UNTOUCHED}`, erase)).toBe(-1);
    for (const step of ["dd if=", `'mkfs.exfat'`, "cp -r", `cmp -s '`]) {
      const at = script.indexOf(step, erase);
      const check = script.lastIndexOf(`quit_if_cancelled ${CANCELLED_ERASED}`, at);
      expect(check, step).toBeGreaterThan(erase);
    }
  });

  it("locks the stick before it unmounts or erases it, so a desktop can't mount it part-way", () => {
    const lock = script.indexOf("flock -x");
    expect(lock).toBeGreaterThan(0);
    expect(lock).toBeLessThan(script.indexOf("lsblk -nrpo"));
    expect(lock).toBeLessThan(script.indexOf("wipefs --all"));
    // udev waits for the lock, so waiting for udev would wait for ourselves.
    expect(script).not.toContain("udevadm settle");
  });

  it("single-quotes for bash", () => {
    expect(sq("a'b")).toBe(`'a'\\''b'`);
  });
});

describe("a Windows stick", () => {
  const media: VolumeDir = {
    kind: "dir",
    name: "",
    entries: [
      { kind: "file", name: "setup.exe", size: 5, source: "/run/media/sam/WIN/setup.exe" },
      {
        kind: "dir",
        name: "sources",
        entries: [
          { kind: "file", name: "install.swm", size: 9, source: "/var/tmp/b/install.swm" },
          { kind: "dir", name: "empty", entries: [] },
        ],
      },
    ],
  };

  it("lists each file with its source, place and size, and folders with no source", () => {
    expect(copyList(media).split("\0").slice(0, -1)).toEqual([
      ...["/run/media/sam/WIN/setup.exe", "setup.exe", "5"],
      ...["", "sources", "0"],
      ...["/var/tmp/b/install.swm", "sources/install.swm", "9"],
      ...["", "sources/empty", "0"],
    ]);
  });

  it("copies the listed files, then the setup files, then checks them all", () => {
    const script = rootScript({
      plan: provision(),
      device: "/dev/sdb",
      diskseq: 14,
      size512: "250069680",
      patches: [],
      partitionIndex: 1,
      staging: "/tmp/files",
      extra: { list: "/tmp/extra.list", bytes: 14 },
      cancelFile: "/tmp/run.cancel",
      eraseFromPct: 50,
    });
    const order = [
      'say 51 "Formatting the USB drive"',
      "Copying Windows media to the USB drive",
      "cp -r '/tmp/files'/.",
      "blockdev --flushbufs",
      'cmp -s "$src"',
      `cmp -s '/tmp/files'/"$rel"`,
    ].map((s) => script.lastIndexOf(s));
    expect(order.every((at, i) => at > (order[i - 1] ?? 0))).toBe(true);
  });

  it("needs udisks to open the ISO, and says so before anything is downloaded", () => {
    const plan: MediaPlan = { ...provision(), windowsInstaller: { splitMb: 3800 } };
    const find = (t: string) => (t === "udisksctl" ? null : `/usr/bin/${t}`);
    expect(missingTools(plan, "pkexec", find)).toEqual(["udisksctl"]);
    expect(missingTools(provision(), "pkexec", find)).toEqual([]);
  });
});

describe("rootFailure", () => {
  it("says a closed password prompt wrote nothing", () => {
    expect(rootFailure({ status: 126 }, "pkexec").message).toBe(
      "The password prompt was closed, so nothing was written. Press Write again and enter your password.",
    );
  });

  it("gives the script's own last line otherwise", () => {
    expect(
      rootFailure(
        { status: 3, stderr: "noise\nThe USB drive changed after it was chosen" },
        "pkexec",
      ).message,
    ).toBe("The USB drive changed after it was chosen");
  });
});

describe("a cancelled write", () => {
  it("says whether the stick had been erased", () => {
    expect(rootFailure({ status: CANCELLED_UNTOUCHED }, "pkexec")).toEqual(
      new WriteCancelled(false),
    );
    const erased = rootFailure({ status: CANCELLED_ERASED }, "pkexec");
    expect(erased).toBeInstanceOf(WriteCancelled);
    expect((erased as WriteCancelled).erased).toBe(true);
  });

  it("counts closing the password prompt after Cancel as the cancel, not as a failure", () => {
    const closed = rootFailure({ status: 126 }, "pkexec", true);
    expect(closed).toBeInstanceOf(WriteCancelled);
    expect((closed as WriteCancelled).erased).toBe(false);
  });
});

describe("writePlanToLinuxDisk", () => {
  const sys: Record<string, string> = {
    "/sys/block/sdb/size": "2097152\n",
    "/sys/block/sdb/queue/logical_block_size": "512\n",
  };

  it("stages the table and files as the user, then runs one script as root", () => {
    const progressFile = join(mkdtempSync(join(tmpdir(), "bootible-run-")), "run.ndjson");
    writeFileSync(progressFile, "");
    let seen: { script: string; staged: string[]; patches: number } | undefined;
    const report = writePlanToLinuxDisk({
      plan: provision(),
      disk: "/dev/sdb",
      diskseq: 14,
      progressFile,
      cancelFile: `${progressFile}.cancel`,
      eraseFromPct: 47,
      readSys: (p) => sys[p] ?? "",
      findTool: (t) => `/usr/bin/${t}`,
      runAsRoot: (script, elevate) => {
        expect(elevate).toBe("pkexec");
        const text = readFileSync(script, "utf8");
        const staging = /cp -r '([^']+)'/.exec(text)?.[1] ?? "";
        seen = {
          script: text,
          staged: readdirSync(staging),
          patches: (text.match(/patch-\d+\.bin/g) ?? []).length,
        };
      },
    });
    expect(seen?.staged).toEqual(
      expect.arrayContaining(provision().files.map((f) => f.path.split("/")[0])),
    );
    // A new GPT is the protective MBR, the primary table and the backup table.
    expect(seen?.patches).toBeGreaterThanOrEqual(2);
    expect(report.partition.index).toBe(1);
    // Below the erase's percentage: nothing is erased while the prompt is open.
    expect(JSON.parse(readFileSync(progressFile, "utf8"))).toMatchObject({
      pct: 46,
      message: expect.stringContaining("Waiting for your password"),
    });
    // The staged files hold secrets, so they are gone afterwards.
    const staging = /cp -r '([^']+)'/.exec(seen?.script ?? "")?.[1] ?? "";
    expect(existsSync(staging)).toBe(false);
  });

  it("refuses before asking for a password when a tool is missing", () => {
    let ran = false;
    expect(() =>
      writePlanToLinuxDisk({
        plan: provision(),
        disk: "/dev/sdb",
        progressFile: join(tmpdir(), "unused.ndjson"),
        cancelFile: join(tmpdir(), "unused.cancel"),
        eraseFromPct: 47,
        readSys: (p) => sys[p] ?? "",
        findTool: (t) => (t === "mkfs.exfat" ? null : `/usr/bin/${t}`),
        runAsRoot: () => {
          ran = true;
        },
      }),
    ).toThrow("This computer is missing mkfs.exfat, so nothing was written.");
    expect(ran).toBe(false);
  });

  it("refuses a plan that keeps the stick's table", () => {
    expect(() =>
      writePlanToLinuxDisk({
        plan: { ...provision(), table: "keep" },
        disk: "/dev/sdb",
        progressFile: join(tmpdir(), "unused.ndjson"),
        cancelFile: join(tmpdir(), "unused.cancel"),
        eraseFromPct: 47,
        runAsRoot: () => {},
      }),
    ).toThrow("can't be written from Linux yet");
  });
});
