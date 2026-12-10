import { beforeEach, describe, expect, it, vi } from "vitest";

// Copy and paste have to be reachable without a mouse and without knowing the
// shortcut: from the Edit menu in the packaged app, and from a right-click.

interface Item {
  label?: string;
  role?: string;
  type?: string;
  enabled?: boolean;
  submenu?: Item[];
}

const electron = vi.hoisted(() => ({
  packaged: true,
  applicationMenu: null as Item[] | null,
  popups: [] as Item[][],
  contextMenu: null as ((event: unknown, params: unknown) => void) | null,
}));

vi.mock("electron", () => ({
  app: {
    get isPackaged() {
      return electron.packaged;
    },
  },
  nativeTheme: { themeSource: "system" },
  Menu: {
    buildFromTemplate: (template: Item[]) => ({
      template,
      popup: () => electron.popups.push(template),
    }),
    setApplicationMenu: (menu: { template: Item[] }) => {
      electron.applicationMenu = menu.template;
    },
  },
}));

const { attachContextMenu, installAppMenu } = await import("./menu");

const roles = (items: Item[] | undefined): string[] =>
  (items ?? []).flatMap((item) => (item.role ? [item.role] : []));

function rightClick(params: Record<string, unknown>): Item[] | undefined {
  electron.popups.length = 0;
  attachContextMenu({
    webContents: {
      on: (_name: string, listener: (event: unknown, params: unknown) => void) => {
        electron.contextMenu = listener;
      },
    },
  } as never);
  electron.contextMenu?.({}, params);
  return electron.popups[0];
}

beforeEach(() => {
  electron.packaged = true;
  electron.applicationMenu = null;
});

describe("installAppMenu", () => {
  it("gives the packaged app an Edit menu with undo, cut, copy, paste and select all", () => {
    installAppMenu("theme.json");
    const edit = electron.applicationMenu?.find((menu) => menu.label === "Edit");
    expect(roles(edit?.submenu)).toEqual(["undo", "redo", "cut", "copy", "paste", "selectAll"]);
  });

  it("uses the system's own edit actions, so their shortcuts and names are the usual ones", () => {
    installAppMenu("theme.json");
    const edit = electron.applicationMenu?.find((menu) => menu.label === "Edit");
    for (const item of edit?.submenu ?? []) {
      if (item.type === "separator") continue;
      expect(item.role).toBeTruthy();
      expect(item.label).toBeUndefined();
    }
  });

  it("leaves a dev run with the default menu", () => {
    electron.packaged = false;
    installAppMenu("theme.json");
    expect(electron.applicationMenu).toBeNull();
  });
});

describe("attachContextMenu", () => {
  const all = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };

  it("offers cut, copy, paste and select all in a field", () => {
    const menu = rightClick({ isEditable: true, editFlags: all, selectionText: "" });
    expect(roles(menu)).toEqual(["cut", "copy", "paste", "selectAll"]);
    expect(menu?.filter((item) => item.role).every((item) => item.enabled)).toBe(true);
  });

  it("greys out what cannot be done, such as copy with nothing selected", () => {
    const menu = rightClick({
      isEditable: true,
      editFlags: { ...all, canCut: false, canCopy: false },
      selectionText: "",
    });
    expect(menu?.find((item) => item.role === "copy")?.enabled).toBe(false);
    expect(menu?.find((item) => item.role === "paste")?.enabled).toBe(true);
  });

  it("offers copy on selected text outside a field", () => {
    const menu = rightClick({ isEditable: false, editFlags: all, selectionText: "KKE5-N2G9" });
    expect(roles(menu)).toEqual(["copy"]);
  });

  it("shows nothing when there is nothing to act on", () => {
    expect(rightClick({ isEditable: false, editFlags: all, selectionText: "  " })).toBeUndefined();
  });
});
