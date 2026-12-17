import { describe, expect, it } from "vitest";
import { attachIsoWithUdisks } from "./linux-iso";
import type { Runner } from "./plan-table";

const AT = "/run/media/sam/CCCOMA_X64FRE";

/** udisksctl and findmnt, answering as they do. The desktop mounts the image by
 *  itself after `desktopLooks` looks; left out, it never does. */
function fake(o: { desktopLooks?: number; mount?: () => void } = {}) {
  const calls: string[] = [];
  let looks = 0;
  let mounted = false;
  const run: Runner = (cmd, args) => {
    calls.push(`${cmd} ${args.join(" ")}`);
    if (args[0] === "loop-setup") return "Mapped file /home/sam/Win 11.iso as /dev/loop4.\n";
    if (args[0] === "mount") {
      o.mount?.();
      mounted = true;
    }
    if (cmd === "findmnt") {
      if (looks++ === o.desktopLooks) mounted = true;
      // findmnt exits 1 when it finds nothing.
      if (!mounted) throw new Error("exit 1");
      return `${AT}\n`;
    }
    return "";
  };
  return { calls, run, mounts: () => calls.filter((c) => c.startsWith("udisksctl mount")) };
}
const noWait = async () => {};

describe("attachIsoWithUdisks", () => {
  it("leaves the mounting to a desktop that does it, so the desktop shows no error", async () => {
    const f = fake({ desktopLooks: 5 });
    const iso = await attachIsoWithUdisks("/home/sam/Win 11.iso", f.run, noWait);
    expect(iso.mountPoint).toBe(AT);
    expect(f.calls[0]).toBe("udisksctl loop-setup --read-only --file /home/sam/Win 11.iso");
    expect(f.mounts()).toEqual([]);
    iso.detach();
    expect(f.calls.slice(-2)).toEqual([
      "udisksctl unmount --block-device /dev/loop4",
      "udisksctl loop-delete --block-device /dev/loop4",
    ]);
  });

  it("mounts the ISO itself where the desktop leaves it alone", async () => {
    const f = fake();
    let waited = 0;
    const iso = await attachIsoWithUdisks("a.iso", f.run, async (ms) => {
      waited += ms;
      expect(f.mounts()).toEqual([]);
    });
    expect(waited).toBe(15_000);
    expect(iso.mountPoint).toBe(AT);
    expect(f.mounts()).toHaveLength(1);
  });

  it("uses the desktop's mount when that came in between", async () => {
    let mounted = false;
    const run: Runner = (cmd, args) => {
      if (args[0] === "loop-setup") return "Mapped file a.iso as /dev/loop4.";
      if (args[0] === "mount") {
        mounted = true;
        throw Object.assign(new Error("exit 1"), {
          stderr: "GDBus.Error:org.freedesktop.UDisks2.Error.AlreadyMounted: Device is mounted",
        });
      }
      if (cmd === "findmnt" && !mounted) throw new Error("exit 1");
      return AT;
    };
    expect((await attachIsoWithUdisks("a.iso", run, noWait)).mountPoint).toBe(AT);
  });

  it("lets go of the ISO when it can't be mounted", async () => {
    const f = fake({
      mount: () => {
        throw new Error("wrong fs type");
      },
    });
    await expect(attachIsoWithUdisks("a.iso", f.run, noWait)).rejects.toThrow("wrong fs type");
    expect(f.calls.at(-1)).toContain("loop-delete");
  });

  it("lets go of the ISO when the person cancels while it opens", async () => {
    const f = fake();
    const cancelled = async () => {
      throw new Error("stopped by the person");
    };
    await expect(attachIsoWithUdisks("a.iso", f.run, cancelled)).rejects.toThrow("stopped");
    expect(f.calls.at(-1)).toContain("loop-delete");
  });
});
