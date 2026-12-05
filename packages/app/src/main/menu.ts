/**
 * The window's menus. A packaged build gets a minimal application menu (edit
 * actions only), so the default menu's Reload, Close-window and DevTools
 * shortcuts can't interrupt a write or slip past the close guard. It also has
 * View, Theme (match system, light, dark). A dev run keeps Electron's default
 * menu. Right-click offers the edit actions that apply
 * to what was clicked.
 */
import {
  app,
  type BrowserWindow,
  Menu,
  type MenuItemConstructorOptions,
  nativeTheme,
} from "electron";
import { saveTheme, THEME_CHOICES } from "./theme";

/**
 * Install the application menu. Call once, after the app is ready and the saved
 * theme has been applied. A theme picked here is applied at once and written to
 * `themeFile`.
 */
export function installAppMenu(themeFile: string): void {
  if (!app.isPackaged) return;
  const template: MenuItemConstructorOptions[] = [
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { type: "separator" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Theme",
          submenu: THEME_CHOICES.map(({ value, label }) => ({
            label,
            type: "radio" as const,
            checked: nativeTheme.themeSource === value,
            click: () => {
              nativeTheme.themeSource = value;
              saveTheme(themeFile, value);
            },
          })),
        },
      ],
    },
  ];
  // macOS puts the first menu under the app's name; it carries Quit, which
  // still goes through the window's close guard.
  if (process.platform === "darwin") template.unshift({ role: "appMenu" });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Right-click: Cut/Copy/Paste/Select all in a field, Copy on selected text. */
export function attachContextMenu(win: BrowserWindow): void {
  win.webContents.on("context-menu", (_event, params) => {
    const template: MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      template.push(
        { role: "cut", enabled: params.editFlags.canCut },
        { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll", enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText.trim()) {
      template.push({ role: "copy" });
    }
    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup({ window: win });
  });
}
