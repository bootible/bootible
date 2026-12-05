/**
 * Where the wizard is running. The desktop app builds media and reaches
 * devices; bootible.dev in a browser can only hand over a script to download.
 * Adapters read this to leave out what the browser cannot do (lib/capabilities:
 * a capability that is not declared leaves no trace).
 */
export const surface = { web: false };
