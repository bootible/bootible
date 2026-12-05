/**
 * Bootible - Cloudflare Pages Function
 *
 * Routes:
 *   /rog        -> targets/ally.ps1 (ROG Ally / Windows)
 *   /deck       -> targets/deck.sh  (Steam Deck / SteamOS)
 *   /rog-beta, /deck-beta, /android-beta -> same scripts, beta channel
 *   /docs       -> Redirect to docs.bootible.dev
 *   /           -> Coming-soon page (browser) or redirect to /deck (CLI)
 *   /preview    -> The new site, until it replaces the coming-soon page
 *   /*.png      -> Static assets (served by Pages)
 *
 * Channels:
 *   Stable routes serve STABLE_REF (a release tag, pinned at deploy time).
 *   '-beta' routes always serve main.
 */

const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com/bootible/bootible';

/**
 * Script routes with SHA256 checksums for integrity verification.
 *   sha256       - beta channel (main); auto-updated by the Update Checksums workflow
 *   sha256Stable - stable channel (STABLE_REF); pinned by the release process
 * Field order matters: CI extracts the beta hash as the first sha256 after the route key.
 */
const ROUTES = {
  '/rog': {
    path: '/targets/ally.ps1',
    description: 'ROG Ally (Windows)',
    sha256: '587eb38c48bb8a93ee1bbc5855736964f099668ccfc806892ff033b6400e6df3',
    sha256Stable: '587eb38c48bb8a93ee1bbc5855736964f099668ccfc806892ff033b6400e6df3',
  },
  '/deck': {
    path: '/targets/deck.sh',
    description: 'Steam Deck (SteamOS)',
    sha256: 'c23f103215486331469565e3448281c1c0edb6e0735554a60b975951de4f1183',
    sha256Stable: 'c23f103215486331469565e3448281c1c0edb6e0735554a60b975951de4f1183',
  },
  '/android': {
    path: '/targets/android.sh',
    description: 'Android (Wireless ADB)',
    sha256: '650742bfccdfa0e9a19b68a0e5980aa28a7912b1781bc221895033e3253d6088',
    sha256Stable: '650742bfccdfa0e9a19b68a0e5980aa28a7912b1781bc221895033e3253d6088',
  },
};

// Cache settings
const SCRIPT_CACHE_TTL = 300; // 5 minutes - how long to serve cached scripts
const STALE_CACHE_TTL = 86400; // 24 hours - how long to keep stale cache as fallback
const FETCH_TIMEOUT_MS = 10000; // 10 second timeout for upstream fetches

// Release channel settings
// Updated by the release process: set to the tag (e.g. 'v1.0.0') in the same
// commit that pins each route's sha256Stable. 'main' means no release yet.
const STABLE_REF = 'main';

/**
 * Fetch with timeout using AbortController
 * @param {string} url - URL to fetch
 * @param {RequestInit} options - Fetch options
 * @param {number} timeoutMs - Timeout in milliseconds
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Compute SHA256 hash of content using Web Crypto API
 */
async function sha256(content) {
  const encoder = new TextEncoder();
  const data = encoder.encode(content);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Detect if request is from a browser (vs curl/PowerShell)
 */
function isBrowser(request) {
  const userAgent = request.headers.get('User-Agent') || '';
  const accept = request.headers.get('Accept') || '';
  return accept.includes('text/html') && userAgent.includes('Mozilla');
}

/**
 * Escape HTML special characters to prevent XSS
 */
function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitize URL to prevent javascript: and data: XSS attacks
 */
function sanitizeUrl(url) {
  const trimmed = url.trim().toLowerCase();
  if (trimmed.startsWith('javascript:') || trimmed.startsWith('data:') || trimmed.startsWith('vbscript:')) {
    return '#blocked';
  }
  return escapeHtml(url);
}

/**
 * Generate plain text help for CLI clients
 */
function getPlainTextHelp() {
  return `Bootible - One-liner setup for gaming handhelds

Usage:

  Steam Deck:
    curl -fsSL https://bootible.dev/deck | bash

  ROG Ally X:
    irm https://bootible.dev/rog | iex

  Android (from host with ADB):
    curl -fsSL https://bootible.dev/android | bash

More info: https://github.com/bootible/bootible
`;
}

/**
 * Landing page HTML. Two pages share one shell that follows DESIGN.md (the
 * app's tokens, bundled fonts, dark and light from the system setting, no
 * remote assets):
 *   getComingSoonPage() - what bootible.dev shows today
 *   getNewSitePage()    - the full new site, served at /preview until launch
 */
const PAGE_STYLES = `
    @font-face { font-family: "Archivo"; font-weight: 400; font-display: swap; src: url("/fonts/archivo-latin-400-normal.woff2") format("woff2"); }
    @font-face { font-family: "Archivo"; font-weight: 600; font-display: swap; src: url("/fonts/archivo-latin-600-normal.woff2") format("woff2"); }
    @font-face { font-family: "Archivo"; font-weight: 800; font-display: swap; src: url("/fonts/archivo-latin-800-normal.woff2") format("woff2"); }
    @font-face { font-family: "JetBrains Mono"; font-weight: 400; font-display: swap; src: url("/fonts/JetBrainsMonoSlashed-Regular.ttf") format("truetype"); }
    :root {
      color-scheme: dark;
      --bg: #0d0e12;
      --surface: #15171d;
      --raised: #1d2028;
      --line: #2c303a;
      --line-strong: #6b7280;
      --ink: #eeecf3;
      --dim: #a3a8b4;
      --muted: #858b98;
      --brand: #f5c400;
      --brand-line: #f5c400;
      --on-brand: #15130a;
      --success: #3fca6f;
      --warning: #ff8a3d;
      --logo-tile: #15171d;
      --sans: "Archivo", "Segoe UI", system-ui, sans-serif;
      --mono: "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
      --ease: cubic-bezier(0.23, 1, 0.32, 1);
    }
    @media (prefers-color-scheme: light) {
      :root {
        color-scheme: light;
        --bg: #f2f3f6;
        --surface: #ffffff;
        --raised: #e8eaef;
        --line: #d5d8e0;
        --ink: #15171d;
        --dim: #474c57;
        --muted: #5c626e;
        --brand-line: #7a5a00;
        --success: #17703a;
        --warning: #a04600;
      }
    }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body { font-family: var(--sans); font-size: 15px; line-height: 1.45; background: var(--bg); color: var(--ink); min-height: 100vh; display: flex; flex-direction: column; }
    main { flex: 1; }
    a { color: inherit; }
    img { max-width: 100%; height: auto; display: block; }
    :focus-visible { outline: 2px solid var(--brand-line); outline-offset: 2px; border-radius: 6px; }
    .wrap { max-width: 1120px; margin: 0 auto; padding: 0 64px; }
    .eyebrow { font-family: var(--mono); font-size: 12px; letter-spacing: 0.24em; text-transform: uppercase; color: var(--muted); }

    .preview-bar { background: var(--raised); border-bottom: 1px solid var(--line); font-family: var(--mono); font-size: 12px; letter-spacing: 0.08em; color: var(--dim); text-align: center; padding: 8px 24px; }

    .top { border-bottom: 1px solid var(--line); }
    .top .wrap { display: flex; align-items: center; justify-content: space-between; gap: 16px; height: 72px; }
    .brand { display: flex; align-items: center; gap: 12px; text-decoration: none; }
    .brand img { width: 32px; height: 32px; }
    .wordmark { font-weight: 800; font-size: 22px; letter-spacing: -0.02em; }
    .wordmark .dot { display: inline-block; width: 6px; height: 6px; margin-left: 4px; border-radius: 999px; background: var(--brand); }
    .top nav { display: flex; gap: 8px; }
    .top nav a { display: inline-flex; align-items: center; height: 40px; padding: 0 12px; border-radius: 8px; color: var(--dim); font-weight: 600; text-decoration: none; }

    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 46px; padding: 0 20px; border-radius: 8px; border: 1px solid var(--line-strong); background: transparent; color: var(--ink); font: 600 15px var(--sans); text-decoration: none; cursor: pointer; transition: transform 120ms var(--ease), background-color 120ms var(--ease); }
    .btn:active { transform: scale(0.97); }
    .btn-primary { background: var(--brand); color: var(--on-brand); border-color: var(--brand-line); }

    .hero { padding: 56px 0 24px; }
    .hero h1 { font-size: clamp(40px, 6.4vw, 76px); font-weight: 800; line-height: 1; letter-spacing: -0.03em; margin: 16px 0 20px; max-width: 13ch; }
    .hero p.sub { font-size: 17px; color: var(--dim); max-width: 58ch; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 32px; }
    .frame { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: var(--surface); }
    .hero .frame { margin-top: 48px; }

    section { padding: 40px 0; }
    h2 { font-size: clamp(22px, 3vw, 30px); font-weight: 800; letter-spacing: -0.02em; line-height: 1.1; margin-bottom: 8px; }
    .lede { color: var(--dim); margin-bottom: 32px; max-width: 64ch; }

    /* The signature panel: a mono label set into the top border. */
    .panel { position: relative; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 28px 24px 24px; }
    .panel > .label { position: absolute; top: -9px; left: 16px; padding: 0 8px; background: var(--bg); font-family: var(--mono); font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--dim); }
    .panel > .label em { font-style: normal; color: var(--warning); }

    .platforms { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 24px 20px; }
    .platform { display: flex; flex-direction: column; gap: 8px; }
    .platform h3 { font-size: 22px; font-weight: 800; letter-spacing: -0.01em; }
    .platform p { color: var(--dim); font-size: 13px; flex: 1; }
    .platform .btn { margin-top: 12px; }

    .ways { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 28px 20px; }
    .way { display: flex; flex-direction: column; gap: 10px; }
    .way h3 { font-size: 22px; font-weight: 800; letter-spacing: -0.01em; }
    .way p { color: var(--dim); }
    .way .needs { font-size: 13px; color: var(--muted); flex: 1; }
    .way .btn { align-self: flex-start; margin-top: 8px; }

    .steps { display: grid; gap: 48px; list-style: none; }
    .step { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); align-items: center; gap: 40px; }
    .step .num { font-family: var(--mono); font-size: 13px; color: var(--muted); }
    .step h3 { font-size: 22px; font-weight: 800; letter-spacing: -0.01em; margin: 8px 0; }
    .step p { color: var(--dim); max-width: 44ch; }

    .devices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px 20px; }
    .device { display: flex; align-items: center; gap: 14px; }
    /* The device logos are drawn for dark backgrounds, so they sit on a dark tile in both themes. */
    .device img { flex: none; width: 48px; height: 48px; padding: 6px; border-radius: 8px; background: var(--logo-tile); object-fit: contain; }
    .device h3 { font-size: 17px; font-weight: 600; }
    .device p { font-size: 13px; color: var(--muted); }
    .more { margin-top: 20px; color: var(--dim); }

    .gets { display: grid; grid-template-columns: repeat(4, 1fr); border-top: 1px solid var(--line); border-left: 1px solid var(--line); }
    .gets div { padding: 20px; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); }
    .gets h3 { font-size: 15px; font-weight: 600; margin-bottom: 4px; }
    .gets p { font-size: 13px; color: var(--dim); }

    .safe ul { list-style: none; display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px 24px; margin-top: 16px; }
    .safe li { position: relative; padding-left: 28px; color: var(--dim); }
    .safe li::before { content: ""; position: absolute; left: 0; top: 2px; width: 18px; height: 18px; background: var(--success); -webkit-mask: var(--tick) center / contain no-repeat; mask: var(--tick) center / contain no-repeat; }
    .safe { --tick: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5'/%3E%3C/svg%3E"); }
    .safe p { color: var(--dim); }

    /* Coming soon */
    .soon { padding: 72px 0 40px; display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 48px; align-items: center; }
    .soon img.mark { width: 96px; height: 96px; margin-bottom: 32px; }
    .soon h1 { font-size: clamp(36px, 5.4vw, 64px); font-weight: 800; line-height: 1.02; letter-spacing: -0.03em; margin: 16px 0 20px; max-width: 14ch; }
    .soon p.sub { font-size: 17px; color: var(--dim); max-width: 52ch; }
    .flash { font-family: var(--mono); font-size: 13px; }
    .flash dl { display: grid; grid-template-columns: auto 1fr; gap: 10px 20px; }
    .flash dt { color: var(--muted); }
    .flash dd { color: var(--ink); }
    .flash .bar { margin: 20px 0 10px; height: 10px; border: 1px solid var(--line-strong); border-radius: 999px; overflow: hidden; }
    .flash .bar span { display: block; height: 100%; width: 62%; background: var(--brand); border-right: 1px solid var(--brand-line); }
    .flash .warn { color: var(--dim); }

    footer { margin-top: 32px; border-top: 1px solid var(--line); }
    footer .wrap { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; padding-top: 24px; padding-bottom: 24px; }
    footer .tag { font-family: var(--mono); font-size: 13px; color: var(--muted); }
    footer nav { display: flex; flex-wrap: wrap; gap: 8px; }
    footer nav a { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; border-radius: 8px; color: var(--dim); font-weight: 600; text-decoration: none; }
    footer nav svg { width: 18px; height: 18px; fill: currentColor; }

    @media (hover: hover) and (pointer: fine) {
      .top nav a:hover, footer nav a:hover, .btn:hover { background: var(--raised); color: var(--ink); }
      .btn-primary:hover { background: var(--brand); color: var(--on-brand); filter: brightness(1.06); }
    }
    @media (max-width: 900px) {
      .step, .ways, .soon { grid-template-columns: minmax(0, 1fr); }
      .step { gap: 20px; }
      .platforms { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .devices { grid-template-columns: minmax(0, 1fr); }
      .gets { grid-template-columns: repeat(2, 1fr); }
    }
    @media (max-width: 760px) {
      .wrap { padding: 0 24px; }
      .safe ul { grid-template-columns: 1fr; }
      .soon { padding-top: 40px; }
    }
    @media (max-width: 480px) {
      .platforms { grid-template-columns: minmax(0, 1fr); }
    }
    @media (prefers-reduced-motion: reduce) {
      html { scroll-behavior: auto; }
      .btn { transition: none; }
      .btn:active { transform: none; }
    }
    @media (forced-colors: active) {
      .safe li::before { background: CanvasText; }
      .btn-primary { border-color: ButtonText; }
      .flash .bar span { background: Highlight; }
    }`;

const GITHUB_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>';
const KOFI_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23.881 8.948c-.773-4.085-4.859-4.593-4.859-4.593H.723c-.604 0-.679.798-.679.798s-.082 7.324-.022 11.822c.164 2.424 2.586 2.672 2.586 2.672s8.267-.023 11.966-.049c2.438-.426 2.683-2.566 2.658-3.734 4.352.24 7.422-2.831 6.649-6.916zm-11.062 3.511c-1.246 1.453-4.011 3.976-4.011 3.976s-.121.119-.31.023c-.076-.057-.108-.09-.108-.09-.443-.441-3.368-3.049-4.034-3.954-.709-.965-1.041-2.7-.091-3.71.951-1.01 3.005-1.086 4.363.407 0 0 1.565-1.782 3.468-.963 1.904.82 1.832 3.011.723 4.311zm6.173.478c-.928.116-1.682.028-1.682.028V7.284h1.77s1.971.551 1.971 2.638c0 1.913-.985 2.667-2.059 3.015z"/></svg>';

/** The shared document: head, header, footer and the copy handler around a page's main content. */
function pageShell({ title, description, indexable, banner, main }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark light">
  ${indexable ? '' : '<meta name="robots" content="noindex">'}
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="preload" href="/fonts/archivo-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin>
  <style>${PAGE_STYLES}
  </style>
</head>
<body>
  ${banner ? `<p class="preview-bar">${banner}</p>` : ''}
  <header class="top">
    <div class="wrap">
      <a class="brand" href="/" aria-label="bootible home">
        <img src="/app-icon-32.svg" alt="" width="32" height="32">
        <span class="wordmark">bootible<span class="dot"></span></span>
      </a>
      <nav aria-label="Site">
        <a href="https://docs.bootible.dev">Docs</a>
        <a href="https://github.com/bootible/bootible">GitHub</a>
      </nav>
    </div>
  </header>

  <main>
    <div class="wrap">${main}
    </div>
  </main>

  <footer>
    <div class="wrap">
      <span class="tag">The missing first hour for your handheld.</span>
      <nav aria-label="Links">
        <a href="https://docs.bootible.dev">Docs</a>
        <a href="https://github.com/bootible/bootible">${GITHUB_ICON} GitHub</a>
        <a href="https://ko-fi.com/gavinmcfall">${KOFI_ICON} Support on Ko-fi</a>
      </nav>
    </div>
  </footer>

</body>
</html>`;
}

/** What bootible.dev shows until the new site launches. */
function getComingSoonPage() {
  return pageShell({
    title: 'bootible: coming soon',
    description: 'bootible is getting its firmware upgraded. A new app and a new bootible.dev are on the way.',
    indexable: true,
    main: `
      <section class="soon">
        <div>
          <img class="mark" src="/app-icon.svg" alt="" width="96" height="96">
          <p class="eyebrow">Coming soon</p>
          <h1>bootible is getting its firmware upgraded.</h1>
          <p class="sub">A new bootible is on the way: an app for your PC or your handheld, and a way to build your setup right here in the browser. Please don't unplug anything.</p>
        </div>
        <div class="panel flash" role="img" aria-label="Firmware update in progress, from version 1 to version 2">
          <span class="label">Firmware update</span>
          <dl>
            <dt>device</dt><dd>bootible.dev</dd>
            <dt>current</dt><dd>v1</dd>
            <dt>installing</dt><dd>v2 / app + web setup</dd>
            <dt>status</dt><dd>writing...</dd>
          </dl>
          <div class="bar"><span></span></div>
          <p class="warn">Do not power off.</p>
        </div>
      </section>`,
  });
}

/** The full new site. Served at /preview until it replaces the coming-soon page. */
function getNewSitePage() {
  const shot = (name, alt) =>
    `<picture><source srcset="/app-${name}-light.webp" media="(prefers-color-scheme: light)"><img src="/app-${name}-dark.webp" width="1440" height="912" loading="lazy" alt="${alt}"></picture>`;
  const releases = 'https://github.com/bootible/bootible/releases';
  return pageShell({
    title: 'bootible: the missing first hour for your handheld',
    description: 'bootible sets up a gaming handheld for you. Download the app for your PC or your device, or build your setup in the browser and pull it down with one command.',
    indexable: false,
    banner: 'Preview of the new bootible.dev. Not live yet: some buttons lead nowhere.',
    main: `
      <section class="hero">
        <p class="eyebrow">ROG Ally / Steam Deck / Android</p>
        <h1>The missing first hour for your handheld.</h1>
        <p class="sub">bootible sets up a gaming handheld for you. Pick your device, choose the apps, emulators and settings you want, and it does the install.</p>
        <div class="actions">
          <a class="btn btn-primary" href="#download">Download bootible</a>
          <a class="btn" href="#web">Set up in your browser</a>
        </div>
        <div class="frame">${shot('home', 'The bootible app with a ROG Ally selected and a Set up this device button')}</div>
      </section>

      <section id="ways" aria-labelledby="ways-title">
        <h2 id="ways-title">Four ways to set up</h2>
        <p class="lede">Same choices, same result. Pick whichever suits where you are and what you have to hand.</p>
        <div class="ways">
          <article class="panel way" id="web">
            <span class="label">In your browser</span>
            <h3>Build it here, run one script</h3>
            <p>Make every choice on bootible.dev, then click Download. You get one script for your handheld, PowerShell for Windows or Bash for SteamOS. Run it on the device.</p>
            <p class="needs">Nothing to install. Needs only the handheld and the internet.</p>
            <a class="btn btn-primary" href="#web">Set up in your browser</a>
          </article>
          <article class="panel way">
            <span class="label">App on the handheld</span>
            <h3>Install, set up, press Go</h3>
            <p>Put bootible on the handheld itself, make your choices on its screen and press Go.</p>
            <p class="needs">Needs only the handheld and the internet.</p>
            <a class="btn" href="#download">Download for your handheld</a>
          </article>
          <article class="panel way">
            <span class="label">App on your PC / cable</span>
            <h3>Plug in and press Go</h3>
            <p>Make your choices on a proper keyboard and screen, plug the handheld into your PC with a USB cable, and press Go.</p>
            <p class="needs">Needs a PC and a USB cable.</p>
            <a class="btn" href="#download">Download for your PC</a>
          </article>
          <article class="panel way">
            <span class="label">App on your PC / USB stick</span>
            <h3>Build a setup USB</h3>
            <p>Make your choices on your PC and bootible writes a setup USB stick. Start the handheld from it for a clean install with everything on.</p>
            <p class="needs">Needs a PC and a USB stick.</p>
            <a class="btn" href="#download">Download for your PC</a>
          </article>
        </div>
      </section>

      <section id="download" aria-labelledby="download-title">
        <h2 id="download-title">Download bootible</h2>
        <p class="lede">Install it on your PC and set up a handheld from there, or install it on the handheld itself.</p>
        <div class="platforms">
          <article class="panel platform">
            <span class="label">PC or handheld</span>
            <h3>Windows</h3>
            <p>Windows 11, on a desktop, laptop or Windows handheld.</p>
            <a class="btn" href="${releases}">Download</a>
          </article>
          <article class="panel platform">
            <span class="label">PC or handheld</span>
            <h3>Linux</h3>
            <p>Desktop Linux, or SteamOS on the handheld itself.</p>
            <a class="btn" href="${releases}">Download</a>
          </article>
          <article class="panel platform">
            <span class="label">Handheld</span>
            <h3>Android</h3>
            <p>Runs on the Android handheld you are setting up.</p>
            <a class="btn" href="${releases}">Download</a>
          </article>
          <article class="panel platform">
            <span class="label">Mac</span>
            <h3>macOS</h3>
            <p>Set up a handheld from your Mac.</p>
            <a class="btn" href="${releases}">Download</a>
          </article>
        </div>
      </section>

      <section id="how" aria-labelledby="how-title">
        <h2 id="how-title">The same three steps either way</h2>
        <p class="lede">You make the choices. bootible does the typing.</p>
        <ol class="steps">
          <li class="step">
            <div>
              <span class="num">01</span>
              <h3>Pick your handheld</h3>
              <p>Choose the platform and the device. bootible knows what each one needs.</p>
            </div>
            <div class="frame">${shot('platform', 'The platform screen: Windows, Linux and Android handhelds')}</div>
          </li>
          <li class="step">
            <div>
              <span class="num">02</span>
              <h3>Choose what gets set up</h3>
              <p>Start from a base, then add apps, emulators, streaming and remote access. Save it as a profile to use again.</p>
            </div>
            <div class="frame">${shot('apps', 'The Choose apps screen with groups of apps to tick')}</div>
          </li>
          <li class="step">
            <div>
              <span class="num">03</span>
              <h3>Roll it out</h3>
              <p>Press Go in the app, build a setup USB, or download your script and run it on the handheld. Nothing changes until you confirm.</p>
            </div>
            <div class="frame">${shot('configure', 'The configure screen with base choices and a three-step summary')}</div>
          </li>
        </ol>
      </section>

      <section aria-labelledby="devices-title">
        <h2 id="devices-title">Handhelds it sets up</h2>
        <p class="lede">Each device has its own tested setup.</p>
        <div class="devices">
          <article class="panel device">
            <span class="label">Windows 11</span>
            <img src="/rog.png" alt="" width="48" height="48">
            <div><h3>ROG Ally</h3><p>Ally, Ally X and Xbox Ally</p></div>
          </article>
          <article class="panel device">
            <span class="label">SteamOS</span>
            <img src="/steamdeck.png" alt="" width="48" height="48">
            <div><h3>Steam Deck</h3><p>Deck and Deck OLED</p></div>
          </article>
          <article class="panel device">
            <span class="label">Android <em>/ preview</em></span>
            <img src="/android.png" alt="" width="48" height="48">
            <div><h3>AYN Thor</h3><p>More Android handhelds to follow</p></div>
          </article>
        </div>
        <p class="more">More handhelds are being added. <a href="https://docs.bootible.dev">The docs</a> list what each one supports.</p>
      </section>

      <section aria-labelledby="gets-title">
        <h2 id="gets-title">What it sets up</h2>
        <p class="lede">Everything is optional. You choose what goes on.</p>
        <div class="gets">
          <div><h3>Apps and tools</h3><p>Discord, Spotify, browsers and more</p></div>
          <div><h3>Gaming</h3><p>Steam, other launchers, Decky Loader</p></div>
          <div><h3>Streaming</h3><p>Moonlight, Chiaki, Sunshine</p></div>
          <div><h3>Emulation</h3><p>EmuDeck, RetroArch</p></div>
          <div><h3>Passwords</h3><p>1Password, Bitwarden</p></div>
          <div><h3>Profiles</h3><p>Save a setup and reuse it on the next device</p></div>
          <div><h3>Optimisation</h3><p>Debloat, tweaks, performance</p></div>
          <div><h3>Remote access</h3><p>SSH, Tailscale, RDP</p></div>
        </div>
      </section>

      <section aria-labelledby="safe-title">
        <div class="panel safe">
          <span class="label">Safe by default</span>
          <h2 id="safe-title">Nothing changes until you say so</h2>
          <p>You see what will happen before it happens, every time.</p>
          <ul>
            <li>Everything is opt-in</li>
            <li>It asks before it erases a drive</li>
            <li>The app works without an account</li>
            <li>Open source, so you can read what it does</li>
          </ul>
        </div>
      </section>`,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Handle root path - landing page for browsers, redirect CLI to /deck
    if (path === '/' || path === '') {
      if (isBrowser(request)) {
        // To launch the new site, serve getNewSitePage() here (indexable, no banner).
        return new Response(getComingSoonPage(), {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=3600',
          },
        });
      }
      // CLI request (curl, wget) - redirect to /deck for convenience
      return Response.redirect(`${url.origin}/deck`, 302);
    }

    // The new site, kept out of search results until it replaces the page above
    if (path === '/preview') {
      return new Response(getNewSitePage(), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    // Redirect old /docs to new docs site
    if (path === '/docs') {
      return Response.redirect('https://docs.bootible.dev', 301);
    }

    // Handle script routes (proxy from GitHub with caching and integrity verification)
    // '-beta' aliases (e.g. /rog-beta) serve the same script from main;
    // stable routes serve the deploy-time pinned STABLE_REF
    const isBeta = path.endsWith('-beta');
    const routeKey = isBeta ? path.slice(0, -'-beta'.length) : path;
    const route = ROUTES[routeKey];
    if (route) {
      // ALL assets for this request come from this ref, and the integrity
      // checksum is selected by the ref actually being served
      const ref = isBeta ? 'main' : STABLE_REF;
      const expectedSha256 = ref === 'main' ? route.sha256 : route.sha256Stable;

      const cache = caches.default;
      // Include ref and query string in cache key so channels stay distinct and ?v=X can bust cache
      const cacheKey = new Request(`https://bootible.dev/cache/${ref}${route.path}${url.search}`, request);

      // Try to get from cache first
      let cachedResponse = await cache.match(cacheKey);
      const cacheAge = cachedResponse
        ? parseInt(cachedResponse.headers.get('X-Bootible-Cached-At') || '0')
        : 0;
      const cacheIsStale = Date.now() - cacheAge > SCRIPT_CACHE_TTL * 1000;

      // If cache is fresh, serve it directly
      if (cachedResponse && !cacheIsStale) {
        const headers = new Headers(cachedResponse.headers);
        headers.set('X-Bootible-Cache', 'HIT');
        return new Response(cachedResponse.body, {
          status: cachedResponse.status,
          headers,
        });
      }

      // Try to fetch fresh from GitHub
      let script = null;
      let fetchError = null;

      try {
        const cacheBuster = Date.now();
        const scriptUrl = `${GITHUB_RAW_BASE}/${ref}${route.path}?cb=${cacheBuster}`;

        const response = await fetchWithTimeout(scriptUrl, {
          headers: { 'Cache-Control': 'no-cache' },
        });

        if (response.ok) {
          script = await response.text();

          // Verify script integrity against the checksum for the ref being served
          const computedHash = await sha256(script);
          if (computedHash !== expectedSha256) {
            console.error(`Integrity check failed for ${route.path}@${ref}: expected ${expectedSha256}, got ${computedHash}`);
            script = null; // Don't use tampered script
            fetchError = `Integrity verification failed (expected ${expectedSha256.slice(0, 8)}..., got ${computedHash.slice(0, 8)}...)`;
          }
        } else {
          fetchError = `GitHub returned ${response.status}`;
        }
      } catch (error) {
        fetchError = `Fetch failed: ${error.message || error}`;
      }

      // If we got a valid script, cache it and serve
      if (script) {
        const responseHeaders = {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'X-Bootible-Device': route.description,
          'X-Bootible-Ref': ref,
          'X-Bootible-Integrity': `sha256-${expectedSha256}`,
          'X-Bootible-Cache': cachedResponse ? 'REFRESH' : 'MISS',
          'X-Bootible-Cached-At': String(Date.now()),
        };

        const freshResponse = new Response(script, { headers: responseHeaders });

        // Cache the response (clone because body can only be read once)
        const cacheResponse = new Response(script, {
          headers: {
            ...responseHeaders,
            'Cache-Control': `public, max-age=${STALE_CACHE_TTL}`,
          },
        });
        await cache.put(cacheKey, cacheResponse);

        return freshResponse;
      }

      // GitHub failed - try stale cache as fallback
      if (cachedResponse) {
        console.warn(`GitHub unavailable, serving stale cache for ${route.path}: ${fetchError}`);
        const headers = new Headers(cachedResponse.headers);
        headers.set('X-Bootible-Cache', 'STALE');
        headers.set('X-Bootible-Stale-Reason', fetchError);
        return new Response(cachedResponse.body, {
          status: cachedResponse.status,
          headers,
        });
      }

      // No cache and GitHub failed
      return new Response(
        `Failed to fetch script and no cached version available.\n` +
        `Error: ${fetchError}\n\n` +
        `GitHub may be temporarily unavailable. Please try again in a few minutes.\n` +
        `If the problem persists, report at https://github.com/bootible/bootible/issues`,
        {
          status: 502,
          headers: { 'Content-Type': 'text/plain' },
        }
      );
    }

    // Static assets - let Pages serve them
    return env.ASSETS.fetch(request);
  },
};
