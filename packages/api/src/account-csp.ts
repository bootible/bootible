/**
 * Cloudflare's Web Analytics, which the zone adds to every page it serves: its
 * script, and the address the script reports to. Nothing else from outside is
 * allowed. Without these the page's own rules turn the script away and the
 * browser logs an error on every visit.
 */
export const ANALYTICS_SCRIPT = "https://static.cloudflareinsights.com";
export const ANALYTICS_REPORT = "https://cloudflareinsights.com";

/**
 * What the account page may load and run: its own files, and the analytics
 * above. The sync passphrase's key work is WebAssembly (Argon2id), which a
 * browser counts as evaluating code, so it is allowed by name, as it is on the
 * phone's page that sends saved passwords.
 */
export const ACCOUNT_CSP = `default-src 'none'; script-src 'self' 'wasm-unsafe-eval' ${ANALYTICS_SCRIPT}; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' ${ANALYTICS_REPORT}; form-action 'none'; base-uri 'none'`;
