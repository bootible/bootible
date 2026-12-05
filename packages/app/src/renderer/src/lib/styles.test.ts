import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Layout and contrast-theme rules that can only be seen in the running app.
// These hold the stylesheet to them, so a later edit can't quietly drop one.

const src = join(__dirname, "..");
const read = (file: string): string =>
  readFileSync(join(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const sheets = {
  base: read("styles.css"),
  components: read("styles/components.css"),
  media: read("styles/media.css"),
  screens: read("styles/screens.css"),
  shell: read("styles/shell.css"),
};

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(css: string, selector: string): string {
  const flat = css.replace(/\s+/g, " ");
  const at = flat.indexOf(`${selector} {`);
  if (at === -1) throw new Error(`no rule for ${selector}`);
  return flat.slice(at + selector.length + 2, flat.indexOf("}", at));
}

/** Everything inside a sheet's `@media (forced-colors: active)` blocks. */
function forcedColors(css: string): string {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const at = css.indexOf("@media (forced-colors: active)", from);
    if (at === -1) break;
    let depth = 0;
    let i = css.indexOf("{", at);
    const start = i;
    do {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
      i++;
    } while (depth > 0 && i < css.length);
    out.push(css.slice(start, i));
    from = i;
  }
  return out.join("\n").replace(/\s+/g, " ");
}

describe("the page is the only scroller", () => {
  it("the window never scrolls, and the views region contains what is positioned in it", () => {
    expect(rule(sheets.base, "html, body")).toContain("overflow: hidden");
    const views = rule(sheets.base, ".views");
    expect(views).toContain("overflow-y: auto");
    // Without this a visually-hidden label far down a screen scrolls the window too.
    expect(views).toContain("position: relative");
  });

  it("the summary rail is sticky, and scrolls inside itself only when taller than the window", () => {
    const rail = rule(sheets.screens, ".summary-rail");
    expect(rail).toContain("position: sticky");
    expect(rail).toMatch(/max-height: calc\(100vh - /);
    expect(rail).toContain("overflow-y: auto");
    // No other part of the wizard layout scrolls on its own.
    for (const selector of [".wizard", ".wizard-body", ".wizard-main"]) {
      expect(rule(sheets.screens, selector)).not.toContain("overflow");
    }
  });
});

describe("buttons and choice cards hold their shape", () => {
  it("a button label never breaks in two; the row of buttons wraps instead", () => {
    expect(rule(sheets.base, ":where(.btn-primary, .btn-ghost)")).toContain("white-space: nowrap");
    expect(rule(sheets.base, ".actions")).toContain("flex-wrap: wrap");
  });

  it("choice cards sit in equal columns, or all stack once the group is narrow", () => {
    expect(rule(sheets.components, ".choice-cards-list")).toContain("flex-wrap: wrap");
    const card = rule(sheets.components, ".choice-cards-list > .choice-card");
    expect(card).toContain("flex: 1 1 calc((var(--stack-below) - 100%) * 999)");
    expect(card).toContain("min-width: 0");
  });

  it("no raw colour is used outside the token block", () => {
    for (const [name, css] of Object.entries(sheets)) {
      const body = name === "base" ? css.slice(css.indexOf("* {")) : css;
      expect(body.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], name).toEqual([]);
    }
  });
});

describe("Windows contrast themes: selected, disabled and focus states keep a real signal", () => {
  it.each([
    ["ChoiceCards selected", "components", ".choice-card.is-sel"],
    ["ChoiceCards disabled", "components", ".choice-card.is-disabled"],
    ["Tabs selected", "components", '.tabs-tab[aria-selected="true"]'],
    ["DiskPicker selected", "components", ".disk-option.is-sel"],
    ["DiskPicker disabled", "components", ".disk-option.is-disabled"],
    ["ToggleRow disabled", "components", ".toggle-row.is-disabled"],
    ["invalid field", "components", ".form-field.is-invalid"],
    ["ProgressPanel frame", "media", ".media-progress"],
    ["ProgressPanel failed", "media", '[data-state="failed"]'],
    ["ProgressPanel bar", "media", ".media-progress-meter"],
    ["CompletionPanel frame", "media", ".media-complete"],
    ["CompletionPanel unclean", "media", '.media-complete[data-tone="attention"]'],
    ["confirm dialog", "media", ".media-dialog"],
    ["account popover", "shell", ".acct-menu"],
    ["account button open", "shell", '.acct-btn[aria-expanded="true"]'],
    ["account item", "shell", ".acct-item:is(:hover, :focus-visible)"],
    ["summary rail current step", "screens", '.rail-step[aria-current="step"] .rail-step-mark'],
    ["running step", "screens", '.step-row[data-tone="running"]'],
    ["focus ring", "base", ":focus-visible"],
    ["selected radios and cards", "base", ".disk-card:has(input:checked)"],
    ["disabled controls", "base", ":disabled"],
  ] as const)("%s", (_name, sheet, selector) => {
    expect(forcedColors(sheets[sheet])).toContain(selector);
  });

  it("uses system colours there, never a token", () => {
    for (const [name, css] of Object.entries(sheets)) {
      const block = forcedColors(css);
      expect(block, name).not.toBe("");
      expect(block, name).not.toMatch(/var\(--(brand|success|warning|danger|info|ink|dim)/);
    }
  });
});
