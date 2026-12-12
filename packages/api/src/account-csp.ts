/**
 * What the account page may load and run: its own files only. The sync
 * passphrase's key work is WebAssembly (Argon2id), which a browser counts as
 * evaluating code, so it is allowed by name, as it is on the phone's page that
 * sends saved passwords.
 */
export const ACCOUNT_CSP =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'";
