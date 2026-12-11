import { describe, expect, it } from "vitest";
import { QEMU_NET, QEMU_VMS, findOvmf, qemuArgs, qemuEnv, sudoersCommand } from "./qemu.mts";
import { needContext } from "./backend.mts";
import { scpArgs, sshArgs } from "./remote.mts";
import { TI_PUBKEY, genDeckProvision, withTiKey } from "./generate.mts";

const run = {
  overlay: "/w/overlay.qcow2",
  code: "/fw/CODE.fd",
  vars: "/w/vars.fd",
  serial: "/w/serial.log",
  pidfile: "/w/qemu.pid",
  cpus: 4,
  mem: "6G",
};

describe("qemu argv", () => {
  const argv = qemuArgs(run);
  const joined = argv.join(" ");

  it("boots the overlay, never the baked image itself", () => {
    expect(joined).toContain("file=/w/overlay.qcow2,if=none,id=nvme0,format=qcow2");
  });
  it("keeps the bake's NVMe serial so the installed OS finds its disk", () => {
    expect(joined).toContain("nvme,drive=nvme0,serial=bootible0");
  });
  it("uses the firmware read-only and a per-case copy of the vars", () => {
    expect(joined).toContain("if=pflash,format=raw,readonly=on,file=/fw/CODE.fd");
    expect(joined).toContain("if=pflash,format=raw,file=/w/vars.fd");
  });
  it("puts the guest on the tap network with the MAC net-up.sh pins an address to", () => {
    expect(joined).toContain(`tap,id=n0,ifname=${QEMU_NET.tap},script=no,downscript=no`);
    expect(joined).toContain(`mac=${QEMU_NET.mac}`);
    expect(joined).not.toContain("-netdev user");
  });
  it("needs KVM and runs headless in the background", () => {
    expect(argv).toContain("-enable-kvm");
    expect(argv).toContain("-daemonize");
    expect(joined).toContain("-pidfile /w/qemu.pid");
    expect(joined).toContain("-display none");
  });
});

describe("findOvmf", () => {
  it("returns the first pair whose code and vars both exist", () => {
    const have = new Set(["/usr/share/OVMF/OVMF_CODE.fd", "/usr/share/OVMF/OVMF_VARS.fd"]);
    expect(findOvmf((p) => have.has(p))).toEqual({
      code: "/usr/share/OVMF/OVMF_CODE.fd",
      vars: "/usr/share/OVMF/OVMF_VARS.fd",
    });
  });
  it("skips a pair with only one half present", () => {
    expect(findOvmf((p) => p === "/usr/share/OVMF/OVMF_CODE_4M.fd")).toBeNull();
  });
});

describe("qemu settings", () => {
  it("needs the image folder and the key", () => {
    expect(() => qemuEnv({ BOOTIBLE_QEMU_KEY: "/k" })).toThrow(/BOOTIBLE_QEMU_IMAGES/);
    expect(() => qemuEnv({ BOOTIBLE_QEMU_IMAGES: "/i" })).toThrow(/BOOTIBLE_QEMU_KEY/);
  });
  it("defaults the guest size", () => {
    const e = qemuEnv({ BOOTIBLE_QEMU_IMAGES: "/i", BOOTIBLE_QEMU_KEY: "/k" });
    expect(e.cpus).toBe(4);
    expect(e.mem).toBe("6G");
  });
  it("knows the SteamOS bake's account", () => {
    expect(QEMU_VMS["steamos-stable"]?.user).toBe("deck");
  });
});

describe("sudo prep", () => {
  it("reads the password from stdin, never the command line", () => {
    const cmd = sudoersCommand("deck");
    expect(cmd).toContain("sudo -S -p ''");
    expect(cmd).not.toContain(QEMU_VMS["steamos-stable"]!.password);
    expect(cmd).toContain("deck ALL=(ALL) NOPASSWD: ALL");
    expect(cmd).toContain("__sudo_ok__");
  });
});

describe("backend context", () => {
  it("a VM case without a backend says how to run it", () => {
    expect(() => needContext(undefined, "deck:minimal")).toThrow(/run it through test\/e2e\/run.mts/);
  });
});

describe("per-target ssh options", () => {
  it("ssh and scp carry the backend's options before the destination", () => {
    const s = sshArgs("K", "deck", "10.77.0.10", { extra: ["-o", "UserKnownHostsFile=/w/kh"] });
    expect(s.indexOf("UserKnownHostsFile=/w/kh")).toBeLessThan(s.indexOf("deck@10.77.0.10"));
    const c = scpArgs("K", "a.sh", "deck", "10.77.0.10", "~/a.sh", ["-o", "UserKnownHostsFile=/w/kh"]);
    expect(c).toContain("UserKnownHostsFile=/w/kh");
  });
});

describe("withTiKey with another backend's key", () => {
  const qemuKey = "ssh-ed25519 AAAAqemu bootible-bake";
  it("authorises both the ti key and the extra key", () => {
    const keys = withTiKey({}, [qemuKey]).ssh?.authorizedKeys ?? [];
    expect(keys).toContain(TI_PUBKEY);
    expect(keys).toContain(qemuKey);
  });
  it("the generated script authorises the extra key", () => {
    expect(genDeckProvision({}, [qemuKey])).toContain("AAAAqemu");
  });
});
