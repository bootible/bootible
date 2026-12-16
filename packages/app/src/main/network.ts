import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

/**
 * How long a connection to one address may take before the next is tried.
 *
 * Node gives each address 250 ms and then drops it for good. On Wi-Fi one lost
 * packet is sent again after a second, so a working connection was given up on
 * and the download failed (seen on a Steam Deck, whose network has no IPv6 to
 * fall back to). fetch itself stops after 10 seconds, so this still leaves time
 * for a second address.
 */
export const CONNECT_ATTEMPT_MS = 5000;

// Each process the app starts has its own setting, so every entry imports this
// file for its effect.
setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);
