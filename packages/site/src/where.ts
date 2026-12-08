// Where the page is open. It reads a device from a computer, over a cable, so
// opened on the device itself it has nothing to offer but a pointer elsewhere.

export interface Surroundings {
  /** navigator.userAgent. */
  userAgent: string;
  /** A touch screen no wider than a phone held upright. */
  smallTouchScreen: boolean;
}

/** The media query behind `smallTouchScreen`. */
export const SMALL_TOUCH_SCREEN = "(pointer: coarse) and (max-width: 760px)";

/**
 * True when the page is open on a handheld or a phone and not on a computer.
 * Android says so in its user agent at any screen size, which covers a handheld
 * held sideways; the screen test covers the phones that are not Android.
 */
export function onHandheld(where: Surroundings): boolean {
  return /\bAndroid\b/i.test(where.userAgent) || where.smallTouchScreen;
}
