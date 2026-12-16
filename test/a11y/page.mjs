// The checks that run inside the app's window. Each function is sent to the page
// as text, so it must stand alone: no imports, nothing from the file around it.
// Each returns a list of findings; an empty list is a pass.

/**
 * Break the screen on show in the ways the checks look for (run.mjs --plant):
 * no focus ring on buttons, something too wide, something that moves, a field
 * that refuses a paste, a failure mark with no icon, words or announcement, and
 * a button too small for a finger.
 */
export function plantFaults() {
  const view = document.querySelector(`.view[data-view="${document.body.dataset.view}"]`);
  const style = document.createElement("style");
  style.textContent =
    "button:focus-visible{outline:none!important;box-shadow:none!important}" +
    ".a11y-wide{width:3000px;height:4px}.a11y-move{transition:opacity 2s!important}";
  document.head.append(style);
  const wide = document.createElement("div");
  wide.className = "a11y-wide";
  const moving = document.createElement("p");
  moving.className = "a11y-move";
  moving.textContent = "moving";
  const field = document.createElement("input");
  field.setAttribute("aria-label", "planted");
  field.addEventListener("paste", (e) => e.preventDefault());
  const flag = document.createElement("span");
  flag.className = "status-error";
  flag.style.cssText = "display:inline-block;width:8px;height:8px";
  const small = document.createElement("button");
  small.setAttribute("aria-label", "planted small");
  small.style.cssText = "width:20px;height:20px;min-width:0;min-height:0;padding:0";
  view?.append(wide, moving, field, flag, small);
}

/** The screen on show: its name, heading, window title and where focus is. */
export function arrival() {
  const view = document.body.dataset.view ?? "";
  const root = document.querySelector(`.view[data-view="${view}"]`);
  const heading = root?.querySelector("h1");
  const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  return {
    view,
    heading: clean(heading?.textContent),
    named: clean(root?.dataset.title) || clean(heading?.textContent),
    title: document.title,
    focusOnHeading: heading !== null && document.activeElement === heading,
    // A dialog the screen opened (the on-screen keyboard) is part of the screen.
    focusInScreen:
      root !== null &&
      (root.contains(document.activeElement) ||
        document.querySelector("dialog:modal")?.contains(document.activeElement) === true),
  };
}

/**
 * Everything on show that Tab should reach, as descriptions. With a modal
 * dialog open, that is what the dialog holds: the rest of the page is inert.
 */
export function tabbables() {
  const shown = (e) => {
    if (!e.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false })) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const describe = (e) => {
    const text = (e.getAttribute("aria-label") ?? e.textContent ?? e.value ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
    return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""} "${text}"`;
  };
  const modal = document.querySelector("dialog:modal");
  const all = [
    ...(modal ?? document).querySelectorAll(
      'button, a[href], input:not([type="hidden"]), select, textarea, summary, [tabindex]',
    ),
  ];
  // One radio in a group takes Tab; the arrow keys move between the rest.
  const radioGroups = new Set();
  return all
    .filter((e) => shown(e) && !e.disabled && e.tabIndex >= 0 && !e.closest("[inert]"))
    .filter((e) => {
      if (e.tagName !== "INPUT" || e.type !== "radio") return true;
      const group = `${e.form?.id ?? ""}/${e.name}`;
      if (radioGroups.has(group)) return false;
      radioGroups.add(group);
      return true;
    })
    .map(describe);
}

/** Where focus is now, and whether a sighted keyboard user can see it. */
export function focusNow() {
  const e = document.activeElement;
  if (!e || e === document.body) return { at: "", body: true };
  const text = (e.getAttribute("aria-label") ?? e.textContent ?? e.value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  const at = `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""} "${text}"`;
  // Which element this is, for telling two with the same description apart
  // (two "Show password" buttons in one dialog, say). Kept off the page itself.
  window.__a11yStops ??= { next: 0, of: new WeakMap() };
  const stops = window.__a11yStops;
  if (!stops.of.has(e)) stops.of.set(e, ++stops.next);
  const r = e.getBoundingClientRect();
  const visible = e.checkVisibility({ checkVisibilityCSS: true }) && r.width > 0 && r.height > 0;
  // The ring may be drawn on the control, or on the label or card that wraps a
  // visually hidden input.
  const ringOn = (n) => {
    if (!n) return false;
    const s = getComputedStyle(n);
    return (
      (s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none"
    );
  };
  const ring = [e, e.parentElement, e.closest("label"), e.nextElementSibling].some(ringOn);
  return {
    at,
    stop: stops.of.get(e),
    body: false,
    visible,
    ring,
    radio: e.tagName === "INPUT" && e.type === "radio",
  };
}

/** Nothing spills sideways and no label is cut off. */
export function overflow() {
  const out = [];
  const page = document.scrollingElement;
  if (page && page.scrollWidth > window.innerWidth + 1) {
    out.push(`the window scrolls sideways (${page.scrollWidth}px wide in ${window.innerWidth}px)`);
  }
  const hiddenOnPurpose = (e) =>
    e.closest(".visually-hidden, .sr-only, [aria-hidden='true'], [hidden]") !== null;
  const name = (e) =>
    `${e.tagName.toLowerCase()}${e.className ? `.${String(e.className).split(" ")[0]}` : ""} "${(e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
  for (const e of document.querySelectorAll("body *")) {
    if (!e.checkVisibility({ checkVisibilityCSS: true }) || hiddenOnPurpose(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > window.innerWidth + 1 || r.left < -1) {
      // Inside something that scrolls sideways on purpose is fine; the page is not.
      let scroller = e.parentElement;
      let inScroller = false;
      while (scroller && scroller !== document.body) {
        const s = getComputedStyle(scroller);
        if (s.overflowX === "auto" || s.overflowX === "scroll" || s.overflowX === "hidden") {
          inScroller = true;
          break;
        }
        scroller = scroller.parentElement;
      }
      if (!inScroller) out.push(`${name(e)} runs off the side of the window`);
    }
    // A region that scrolls up and down must not also need scrolling sideways.
    // (A block of code or a table may: that is how it stays readable.)
    const flow = getComputedStyle(e).overflowX;
    if (
      (flow === "auto" || flow === "scroll") &&
      !e.matches("pre, code, table, .table-wrap") &&
      e.scrollWidth > e.clientWidth + 1
    ) {
      out.push(`${name(e)} needs sideways scrolling`);
    }
    if (e.matches("button, a, label, h1, h2, h3, legend, summary")) {
      const s = getComputedStyle(e);
      const clips = s.overflowX === "hidden" || s.overflowX === "clip";
      if (clips && s.textOverflow !== "ellipsis" && e.scrollWidth > e.clientWidth + 1) {
        out.push(`${name(e)} is cut off`);
      }
    }
  }
  return [...new Set(out)];
}

/**
 * In the hand, with the page marked for a finger or a controller: every control
 * is at least 44px each way, and the D-pad gets to every one of them from the
 * screen's first. It asks the app's own controller code, which run.mjs puts on
 * the page as window.__controller.
 */
export function handheld() {
  const out = [];
  const { reachable, nextControl } = window.__controller;
  const name = (e) => {
    // A field's name is its label's words; a button's is its own.
    const text = (
      e.getAttribute("aria-label") ||
      e.labels?.[0]?.textContent ||
      e.textContent ||
      e.getAttribute("placeholder") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40);
    const type = e.getAttribute("type");
    return `${e.tagName.toLowerCase()}${type ? `[${type}]` : ""}${e.id ? `#${e.id}` : ""} "${text}"`;
  };
  const place = (e) => {
    const r = e.getBoundingClientRect();
    return `${Math.round(r.width)} by ${Math.round(r.height)}px at ${Math.round(r.left)}, ${Math.round(r.top)}`;
  };
  const controls = reachable(document);
  for (const e of controls) {
    // A control inside a label is pressed through the label, which is the target.
    const own = e.getBoundingClientRect();
    const label = e.closest("label")?.getBoundingClientRect();
    const width = Math.max(own.width, label?.width ?? 0);
    const height = Math.max(own.height, label?.height ?? 0);
    if (width < 43.5 || height < 43.5) {
      out.push(`${name(e)} is ${Math.round(width)} by ${Math.round(height)}px, under 44`);
    }
  }
  // Every direction from every control reached so far, starting in the screen.
  const start = controls.find((e) => e.closest("main, dialog")) ?? controls[0];
  const seen = new Set(start ? [start] : []);
  const queue = start ? [start] : [];
  while (queue.length > 0) {
    const from = queue.shift();
    // The app scrolls to the control it moves to, which settles what is then
    // above and below a bar that stays in view.
    from.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    for (const direction of ["up", "down", "left", "right"]) {
      const next = nextControl(from, controls, direction);
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  for (const e of controls) {
    if (!seen.has(e)) out.push(`the D-pad never reaches ${name(e)} (${place(e)})`);
  }
  return [...new Set(out)];
}

/** With reduced motion asked for, nothing on show moves. */
export function motion() {
  const out = [];
  // The busy spinner is kept on purpose: it is the only sign that work is going on.
  const allowed = ".status-spinner, .busy";
  const name = (e) =>
    `${e.tagName.toLowerCase()}${e.className ? `.${String(e.className).split(" ")[0]}` : ""}`;
  for (const a of document.getAnimations()) {
    const target = a.effect?.target;
    if (!target?.checkVisibility?.() || target.closest(allowed)) continue;
    const timing = a.effect.getComputedTiming();
    if (a.playState === "running" && Number(timing.duration) > 20) {
      out.push(`${name(target)} is still animating`);
    }
  }
  for (const e of document.querySelectorAll("body *")) {
    if (!e.checkVisibility() || e.closest(allowed)) continue;
    const s = getComputedStyle(e);
    const longest = Math.max(...s.transitionDuration.split(",").map((d) => Number.parseFloat(d)));
    if (longest > 0.02) out.push(`${name(e)} still has a ${longest}s transition`);
  }
  return [...new Set(out)];
}

/** Fields let copy, cut and paste through, and their text can be selected. */
export function clipboard() {
  const out = [];
  for (const e of document.querySelectorAll("input, textarea")) {
    if (!e.checkVisibility() || e.disabled) continue;
    if (["checkbox", "radio", "button", "submit", "file", "range"].includes(e.type)) continue;
    const label = `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}`;
    for (const kind of ["copy", "cut", "paste"]) {
      // A password may refuse copy and cut; every field must take a paste.
      if (e.type === "password" && kind !== "paste") continue;
      const event = new ClipboardEvent(kind, { bubbles: true, cancelable: true });
      e.dispatchEvent(event);
      if (event.defaultPrevented) out.push(`${label} blocks ${kind}`);
    }
    if (getComputedStyle(e).userSelect === "none") out.push(`${label} text cannot be selected`);
  }
  return out;
}

/** A result or state is never carried by colour alone, and results are read out. */
export function states() {
  const out = [];
  const shown = (e) => e.checkVisibility({ checkVisibilityCSS: true });
  const name = (e) =>
    `${e.tagName.toLowerCase()}${e.className ? `.${String(e.className).split(" ")[0]}` : ""} "${(e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;

  // A message styled as success, warning or failure carries an icon or words.
  const toned = /(^|[\s-])(ok|success|error|danger|warn|warning|fail|failed)($|[\s-])/;
  for (const e of document.querySelectorAll("[class]")) {
    if (!shown(e) || !toned.test(String(e.className))) continue;
    const words = (e.textContent ?? "").trim().length > 0;
    const icon = e.querySelector("svg, img") !== null || e.matches("svg, img");
    const labelled = e.hasAttribute("aria-label") || e.closest("[aria-label]") !== null;
    if (!words && !icon && !labelled) out.push(`${name(e)} shows its state by colour only`);
  }

  // A chosen option says so to a screen reader, not only by its look.
  for (const e of document.querySelectorAll(".selected, .is-selected, .active, .is-active")) {
    if (!shown(e) || !e.matches("button, [role], a, label, li")) continue;
    const told =
      ["aria-checked", "aria-selected", "aria-pressed", "aria-current", "aria-expanded"].some(
        (a) => e.hasAttribute(a),
      ) || e.querySelector("input:checked") !== null;
    if (!told) out.push(`${name(e)} looks chosen but does not say so`);
  }

  // Places where a result or progress appears are announced when they change.
  // (A plain note that is there on arrival is read in its place, so it is not one.)
  const changing = '.status-error, .status-loading, [class*="progress"], [class*="error"]';
  for (const e of document.querySelectorAll(changing)) {
    if (!shown(e) || e.matches("svg, svg *, input, button")) continue;
    // Only the outermost such element needs to be the live region.
    if (e.parentElement?.closest(changing)) continue;
    const live = e.closest(
      '[role="status"], [role="alert"], [role="log"], [role="progressbar"], [aria-live], progress, output',
    );
    const within = e.querySelector(
      '[role="status"], [role="alert"], [role="log"], [role="progressbar"], [aria-live], progress, output',
    );
    if (!live && !within) out.push(`${name(e)} would change without being read out`);
  }
  return [...new Set(out)];
}
