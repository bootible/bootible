// Browser-safe value exports.
//
// The renderer can `import type` from the main barrel ("@bootible/core") freely —
// types erase — but a VALUE import of the barrel pulls Node-only modules (fs/path,
// via autounattend / bootstrap / deck-provision) into the renderer bundle, which
// the browser can't include. This subpath ("@bootible/core/browser") re-exports
// only pure-data modules whose full import graph is Node-free, so the renderer can
// value-import shared defaults instead of hand-duplicating them (coding-standard #8).
//
// Add a module here only after confirming its transitive imports use no `node:`
// builtins — the renderer build (electron-vite) fails loudly if one slips through.

export type { AndroidConfig, AynSettings } from "./android-config";
export {
  AUTO_ROTATE_OPTIONS,
  AYN_CONTROLLER_STYLES,
  AYN_FAN_MODES,
  AYN_PERFORMANCE_MODES,
  CHILD_PROCESS_APPS,
  DEFAULT_ANDROID_CONFIG,
  DUAL_SCREEN_APPS,
  DUAL_SCREEN_SELF,
  DUAL_SCREEN_SET,
  dualScreenHelp,
  normalizeAndroidConfig,
} from "./android-config";
export type { AndroidFacts } from "./android-device";
export {
  ANDROID_VENDORS,
  identifyAndroidDevice,
  PLAY_STORE_PACKAGE,
  parseAndroidFacts,
  parseGetprop,
  parsePackages,
  parsePhysicalSize,
} from "./android-device";
export { playStoreApps } from "./android-plan";
// What the web builder needs to list choices and make a script (design-web-builder.md).
export { deviceSummary } from "./app-view";
export { APP_GROUPS } from "./apps";
export { BASES, baseById, baseModuleIds, UNIVERSAL_FLOOR } from "./bases";
export { buildConfig } from "./bootible-config";
export type { AppCategory, CatalogApp } from "./catalog";
export {
  androidCatalog,
  androidCategory,
  browserApps,
  CATEGORY_META,
  CATEGORY_ORDER,
  catalogApp,
} from "./catalog";
export {
  FLATPAK_APPS,
  fetchDeckyPlugins,
  missingDeckyPlugins,
  PASSWORD_MANAGERS,
  RECOMMENDED_DECKY_PLUGINS,
} from "./deck-apps";
export { DEFAULT_DECK_CONFIG } from "./deck-config";
export { generateDeckProvision } from "./deck-provision";
export type {
  DeviceCapabilities,
  MediaMode,
  NetworkCapability,
  VerifyMode,
} from "./device-capabilities";
export { capabilitiesFor, devicesWithCapabilities } from "./device-capabilities";
export { windowsComputerName } from "./hostname";
export type { LinkBundle, LinkKeyPair, LinkPasswords } from "./link-secrets";
export {
  isLinkPublicKey,
  MAX_BUNDLE_CHARS,
  newLinkKeyPair,
  openFromLink,
  parseLinkBundle,
  sealForLink,
} from "./link-secrets";
export {
  OBTAINIUM_GITHUB_PROXY_HELP,
  OBTAINIUM_GITHUB_PROXY_INVALID,
  OBTAINIUM_GITHUB_PROXY_LABEL,
  OBTAINIUM_GITHUB_TOKEN_HELP,
  OBTAINIUM_GITHUB_TOKEN_LABEL,
  OBTAINIUM_GITLAB_TOKEN_HELP,
  OBTAINIUM_GITLAB_TOKEN_LABEL,
  OBTAINIUM_PACKAGE,
  OBTAINIUM_SEED_DESC,
  OBTAINIUM_SEED_LABEL,
  obtainiumAccess,
  obtainiumProxyHost,
  parseRepoLink,
} from "./obtainium";
export type { PlanHeading, PlanSection } from "./plan-description";
export { describeDeckPlan, describeWindowsPlan, planLines } from "./plan-description";
export { PLATFORMS, platformForOs, ROADMAP_DEVICES } from "./platforms";
export { STORE_APPS_LIMIT, storeAppPackage } from "./play-store";
export { devicePickStatus, deviceProfile, usesDeckCarrier } from "./profiles";
export { buildSettings, resolveModules } from "./provisioning-plan";
export { REMOVAL_CATALOG } from "./removals";
export type { Sighting, SightingResult } from "./sighting";
export { buildSighting, parseSighting } from "./sighting";
export { sshKeyIdentity } from "./ssh-key";
export { generateStripScript } from "./strip";
export type { SetupFile, WebWindowsRequest } from "./web-setup";
export { buildDeckSetup, buildWindowsSetup } from "./web-setup";
export { suggestWindowsAccountName, windowsMsaUsernameCandidate } from "./windows-account-name";
