import { describe, expect, it } from "vitest";
import { attachIsoWithUdisks } from "./linux-iso";
import type { Runner } from "./plan-table";

/** udisksctl and findmnt, answering as they do on a desktop. */
function fake(over: Record<string, () => string> = {}): { run: Runner; calls: string[] } {
  const calls: string[] = [];
  const answers: Record<string, () => string> = {
    "loop-setup": () => "Mapped file /home/sam/Win 11.iso as /dev/loop4.\n",
    mount: () => "Mounted /dev/loop4 at /run/media/sam/CCCOMA_X64FRE\n",
    "--noheadings": () => "/run/media/sam/CCCOMA_X64FRE\n",
    ...over,
  };
  return {
    calls,
    run: (cmd, args) => {
      calls.push(`${cmd} ${args.join(" ")}`);
      return answers[args[0] ?? ""]?.() ?? "";
    },
  };
}

describe("attachIsoWithUdisks", () => {
  it("attaches the ISO read-only and gives where it is mounted, then lets go of it", () => {
    const f = fake();
    const iso = attachIsoWithUdisks("/home/sam/Win 11.iso", f.run);
    expect(iso.mountPoint).toBe("/run/media/sam/CCCOMA_X64FRE");
    expect(f.calls[0]).toBe("udisksctl loop-setup --read-only --file /home/sam/Win 11.iso");
    iso.detach();
    expect(f.calls.slice(-2)).toEqual([
      "udisksctl unmount --block-device /dev/loop4",
      "udisksctl loop-delete --block-device /dev/loop4",
    ]);
  });

  it("uses the mount a desktop made by itself", () => {
    const f = fake({
      mount: () => {
        throw Object.assign(new Error("exit 1"), {
          stderr: "GDBus.Error:org.freedesktop.UDisks2.Error.AlreadyMounted: Device is mounted",
        });
      },
    });
    expect(attachIsoWithUdisks("a.iso", f.run).mountPoint).toBe("/run/media/sam/CCCOMA_X64FRE");
  });

  it("lets go of the ISO when it can't be mounted", () => {
    const f = fake({
      mount: () => {
        throw new Error("wrong fs type");
      },
    });
    expect(() => attachIsoWithUdisks("a.iso", f.run)).toThrow("wrong fs type");
    expect(f.calls.at(-1)).toContain("loop-delete");
  });
});
