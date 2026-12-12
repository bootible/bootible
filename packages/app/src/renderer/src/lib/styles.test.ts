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

/** Everything inside a sheet's block for one `@media` condition. */
function media(css: string, condition: string): string {
  const at = css.indexOf(`@media ${condition}`);
  if (at === -1) throw new Error(`no @media ${condition}`);
  let depth = 0;
  let i = css.indexOf("{", at);
  const start = i;
  do {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") depth--;
    i++;
  } while (depth > 0 && i < css.length);
  return css.slice(start, i);
}

describe("a finger or a controller gets 44px targets", () => {
  it("the smallest target is 44px", () => {
    expect(rule(sheets.base, ":root")).toContain("--target-min: 44px");
  });

  it("every control height rises to it, so nothing sized from them is left small", () => {
    expect(sheets.base.replace(/\s+/g, " ")).toContain(
      ':root[data-targets="large"] { --control-sm: var(--target-min); --control-md: var(--target-min); --control-lg: var(--target-lg); }',
    );
  });

  it("no control has a fixed height or width under 44px of its own", () => {
    // A control's size comes from a control token. A raw pixel size on one of
    // these would stay small on a handheld however the tokens are set.
    const controls =
      /(?:^|[\s,}])(?:button|select|summary|\.btn[\w-]*|\.tabs-tab|\.link-button|\.img-btn|\.pw-eye|\.icon-btn|\.picker-detail-sum|\.chip[\w-]*)\s*\{([^}]*)\}/g;
    const small: string[] = [];
    for (const css of Object.values(sheets)) {
      for (const match of css.matchAll(controls)) {
        for (const size of (match[1] ?? "").matchAll(
          /(?:^|[\s;])(?:min-)?(?:height|width):\s*(\d+)px/g,
        )) {
          if (Number(size[1]) < 44) small.push(match[0].trim().slice(0, 60));
        }
      }
    }
    expect(small).toEqual([]);
  });

  it("the Details button has a width as well as a height", () => {
    const details = rule(sheets.components, ".picker-detail-sum");
    expect(details).toContain("min-width: var(--control-sm)");
    expect(details).toContain("min-height: var(--control-sm)");
  });

  it("a group's Select all box is pressed through a label that grows to 44px", () => {
    expect(rule(sheets.shell, ':root[data-targets="large"] .app-group-pick')).toContain(
      "width: var(--target-min); height: var(--target-min)",
    );
    // The heading makes room, so the label never covers the group's name.
    expect(rule(sheets.shell, ':root[data-targets="large"] .app-group-sum')).toContain(
      "padding-left: calc(var(--space-1) + var(--target-min) + var(--space-2))",
    );
  });

  it("tick boxes grow too", () => {
    expect(
      rule(
        sheets.base,
        ':root[data-targets="large"] :where(input[type="checkbox"], input[type="radio"])',
      ),
    ).toContain("width: var(--check-lg); height: var(--check-lg)");
  });
});

describe("a controller gets a ring that can be seen at arm's length", () => {
  it("the ring is twice the usual line", () => {
    const ring = rule(sheets.base, ':root[data-input="controller"]');
    expect(ring).toContain("--focus-ring: 0 0 0 3px var(--bg), 0 0 0 7px var(--brand-line)");
    expect(ring).toContain("--focus-ring-inset:");
  });

  it("the ring follows focus itself, not only focus a keyboard gave", () => {
    const flat = sheets.base.replace(/\s+/g, " ");
    expect(flat).toContain(
      ':root[data-input="controller"] :where(a, button, input, select, textarea, summary, [tabindex], [role="tab"], [role="radio"]):focus { outline: 2px solid transparent; outline-offset: 2px; box-shadow: var(--focus-ring); }',
    );
    expect(flat).toContain(
      ':root[data-input="controller"] :where(.app-group) :where(summary, button, [tabindex]):focus { box-shadow: var(--focus-ring-inset); }',
    );
  });

  it("a list or slider being changed with the D-pad is marked", () => {
    expect(rule(sheets.base, ":is(select, input)[data-adjusting]")).toContain(
      "border-color: var(--brand-line)",
    );
  });

  it("the footer's hints stay hidden until a controller is used", () => {
    expect(rule(sheets.base, ".pad-hints[hidden]")).toContain("display: none");
  });
});

describe("a short window gives its height to the content", () => {
  const short = media(sheets.base, "(max-height: 720px)").replace(/\s+/g, " ");

  it("the page's own padding and title shrink", () => {
    expect(short).toContain("--page-pad-y: var(--space-6)");
    expect(short).toContain("--text-title: var(--text-title-min)");
  });

  it("the bars shrink, and what is sized from them is told", () => {
    expect(short).toContain(".sysbar { padding-block: var(--space-3); }");
    expect(short).toContain(".baseline { padding-block: var(--space-2); }");
    expect(short).toContain("--shell-chrome:");
  });

  it("every screen takes its top and bottom padding from the one token", () => {
    expect(sheets.base).not.toContain("padding: var(--space-10) var(--page-pad)");
    expect(sheets.base.match(/padding: var\(--page-pad-y\) var\(--page-pad\)/g)?.length).toBe(4);
  });
});
