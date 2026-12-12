/**
 * The window's remembered size and position: a small JSON file in userData,
 * read at launch and written when the window moves, resizes or closes. The
 * clamp is pure (no Electron imports) so it runs under vitest; index.ts feeds it
 * the displays' work areas.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  bounds: Rect;
  maximized: boolean;
}

export const MIN_WIDTH = 800;
export const MIN_HEIGHT = 560;
export const DEFAULT_WIDTH = 1040;
export const DEFAULT_HEIGHT = 720;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Read a saved state, or null when the text is not what saveWindowState wrote. */
export function parseWindowState(raw: string): WindowState | null {
  try {
    const data = JSON.parse(raw) as { bounds?: Partial<Rect>; maximized?: unknown } | null;
    const b = data?.bounds;
    if (!b || !isNum(b.x) || !isNum(b.y) || !isNum(b.width) || !isNum(b.height)) return null;
    return {
      bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
      maximized: data?.maximized === true,
    };
  } catch {
    return null;
  }
}

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * The first window, with nothing saved. On a screen with room for it, the
 * default size centred in the work area. On a handheld's screen (the Ally's
 * work area is about 1280x672 at its default scaling) the default would hang
 * off the edge, so the window fills the work area and starts maximised.
 */
export function firstWindow(area: Rect): WindowState {
  if (area.width < DEFAULT_WIDTH || area.height < DEFAULT_HEIGHT) {
    return { bounds: { ...area }, maximized: true };
  }
  return {
    bounds: {
      x: Math.round(area.x + (area.width - DEFAULT_WIDTH) / 2),
      y: Math.round(area.y + (area.height - DEFAULT_HEIGHT) / 2),
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
    },
    maximized: false,
  };
}

/**
 * Fit saved bounds to the displays that exist now. The window goes to the work
 * area it overlaps most (a monitor that has since been unplugged leaves none, so
 * it falls back to the first, the primary). It is never smaller than the minimum
 * window, never larger than the work area, and never hangs off its edge.
 */
export function clampBounds(saved: Rect, workAreas: Rect[]): Rect {
  const first = workAreas[0];
  if (!first) return { ...saved };
  let area = first;
  let best = 0;
  for (const candidate of workAreas) {
    const overlap = overlapArea(saved, candidate);
    if (overlap > best) {
      best = overlap;
      area = candidate;
    }
  }
  const width = Math.round(Math.min(Math.max(saved.width, MIN_WIDTH), area.width));
  const height = Math.round(Math.min(Math.max(saved.height, MIN_HEIGHT), area.height));
  const x = Math.round(Math.min(Math.max(saved.x, area.x), area.x + area.width - width));
  const y = Math.round(Math.min(Math.max(saved.y, area.y), area.y + area.height - height));
  return { x, y, width, height };
}

export function loadWindowState(file: string): WindowState | null {
  if (!existsSync(file)) return null;
  try {
    return parseWindowState(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Best-effort: a failed save only costs the remembered position. */
export function saveWindowState(file: string, state: WindowState): void {
  try {
    writeFileSync(file, JSON.stringify(state));
  } catch {
    // userData not writable: the window opens at its default size next time.
  }
}
