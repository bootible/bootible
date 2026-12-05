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
 * Landing page HTML. Two pages, with no remote assets:
 *   getComingSoonPage() - what bootible.dev shows today, in a shell that follows DESIGN.md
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
      --sans: "Archivo", "Segoe UI", system-ui, sans-serif;
      --mono: "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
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

    .top { border-bottom: 1px solid var(--line); }
    .top .wrap { display: flex; align-items: center; justify-content: space-between; gap: 16px; height: 72px; }
    .brand { display: flex; align-items: center; gap: 12px; text-decoration: none; }
    .brand img { width: 32px; height: 32px; }
    .wordmark { font-weight: 800; font-size: 22px; letter-spacing: -0.02em; }
    .wordmark .dot { display: inline-block; width: 6px; height: 6px; margin-left: 4px; border-radius: 999px; background: var(--brand); }
    .top nav { display: flex; gap: 8px; }
    .top nav a { display: inline-flex; align-items: center; height: 40px; padding: 0 12px; border-radius: 8px; color: var(--dim); font-weight: 600; text-decoration: none; }

    /* The signature panel: a mono label set into the top border. */
    .panel { position: relative; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 28px 24px 24px; }
    .panel > .label { position: absolute; top: -9px; left: 16px; padding: 0 8px; background: var(--bg); font-family: var(--mono); font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--dim); }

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
      .top nav a:hover, footer nav a:hover { background: var(--raised); color: var(--ink); }
    }
    @media (max-width: 900px) {
      .soon { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 760px) {
      .wrap { padding: 0 24px; }
      .soon { padding-top: 40px; }
    }
    @media (prefers-reduced-motion: reduce) {
      html { scroll-behavior: auto; }
    }
    @media (forced-colors: active) {
      .flash .bar span { background: Highlight; }
    }`;

const GITHUB_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>';
const KOFI_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23.881 8.948c-.773-4.085-4.859-4.593-4.859-4.593H.723c-.604 0-.679.798-.679.798s-.082 7.324-.022 11.822c.164 2.424 2.586 2.672 2.586 2.672s8.267-.023 11.966-.049c2.438-.426 2.683-2.566 2.658-3.734 4.352.24 7.422-2.831 6.649-6.916zm-11.062 3.511c-1.246 1.453-4.011 3.976-4.011 3.976s-.121.119-.31.023c-.076-.057-.108-.09-.108-.09-.443-.441-3.368-3.049-4.034-3.954-.709-.965-1.041-2.7-.091-3.71.951-1.01 3.005-1.086 4.363.407 0 0 1.565-1.782 3.468-.963 1.904.82 1.832 3.011.723 4.311zm6.173.478c-.928.116-1.682.028-1.682.028V7.284h1.77s1.971.551 1.971 2.638c0 1.913-.985 2.667-2.059 3.015z"/></svg>';

/** The coming-soon document: head, header and footer around the main content. */
function pageShell({ title, description, indexable, main }) {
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
      <span class="tag">The missing first hour for your gaming device.</span>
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

/** Styles for the new site. It has its own dark stage, set by the hero images, so it does not use PAGE_STYLES. */
const NEW_SITE_STYLES = `
    @font-face { font-family: "Archivo"; font-weight: 400; font-display: swap; src: url("/fonts/archivo-latin-400-normal.woff2") format("woff2"); }
    @font-face { font-family: "Archivo"; font-weight: 600; font-display: swap; src: url("/fonts/archivo-latin-600-normal.woff2") format("woff2"); }
    @font-face { font-family: "Archivo"; font-weight: 800; font-display: swap; src: url("/fonts/archivo-latin-800-normal.woff2") format("woff2"); }

    :root {
      color-scheme: dark;
      --stage: #030201;      /* matches the edges of the hero images */
      --stage-rgb: 3 2 1;
      --panel: #100e0a;
      --line: #2a2620;
      --line-strong: #5a5346;
      --ink: #f4f1ea;
      --dim: #b5aea0;
      --brand: #f5c400;
      --on-brand: #15130a;
      --danger: #ff9a5c;
      --pad: clamp(24px, 4.2vw, 64px);
      --ease: cubic-bezier(0.23, 1, 0.32, 1);
    }

    * { margin: 0; padding: 0; box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body { font-family: "Archivo", "Segoe UI", system-ui, sans-serif; font-size: 17px; line-height: 1.5; background: var(--stage); color: var(--ink); }
    a { color: inherit; }
    img { display: block; max-width: 100%; }
    :focus-visible { outline: 2px solid var(--brand); outline-offset: 3px; border-radius: 6px; }
    small { font-size: 0.6em; font-weight: 600; color: var(--dim); letter-spacing: 0; margin-left: 0.4em; }

    /* Hero: one screen, image behind, pitch on the left, device picker along the bottom. */
    .hero { position: relative; min-height: 100svh; display: grid; grid-template-rows: auto 1fr auto; overflow: hidden; isolation: isolate; }
    .hero-art { position: absolute; inset: 0; z-index: -1; }
    .hero-art img { width: 100%; height: 100%; object-fit: cover; object-position: 72% 50%; }
    /* Darken the left for the type and fade the bottom into the page. */
    .hero-art::after { content: ""; position: absolute; inset: 0; background:
      linear-gradient(90deg, var(--stage) 0%, rgb(var(--stage-rgb) / 0.86) 26%, rgb(var(--stage-rgb) / 0) 58%),
      linear-gradient(0deg, var(--stage) 0%, rgb(var(--stage-rgb) / 0) 26%); }

    .top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 28px var(--pad) 0; }
    .brand { display: flex; align-items: center; gap: 12px; text-decoration: none; font-weight: 800; font-size: 26px; letter-spacing: -0.03em; }
    .brand img { width: 32px; height: 32px; }
    .top nav { display: flex; gap: 4px; }
    .top nav a { padding: 10px 14px; border-radius: 8px; text-decoration: none; font-weight: 600; color: var(--ink); }

    .pitch { align-self: center; padding: 40px var(--pad); max-width: min(760px, 58vw); }
    h1 { font-size: clamp(56px, 8.6vw, 148px); font-weight: 800; line-height: 0.92; letter-spacing: -0.045em; }
    h1 span { color: var(--brand); }
    .sub { margin-top: 28px; font-size: clamp(18px, 1.5vw, 23px); line-height: 1.4; color: var(--dim); max-width: 22em; }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 36px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; min-height: 58px; padding: 0 28px; border-radius: 12px; border: 1px solid var(--line-strong); background: rgb(var(--stage-rgb) / 0.55); color: var(--ink); font: 800 19px "Archivo", sans-serif; letter-spacing: -0.01em; text-decoration: none; transition: transform 120ms var(--ease), background-color 120ms var(--ease); }
    .btn.primary { background: var(--brand); border-color: var(--brand); color: var(--on-brand); }
    .btn:active { transform: scale(0.97); }
    .fine { margin-top: 18px; font-size: 14px; color: var(--dim); }

    .pick { display: grid; grid-template-columns: minmax(0, 1.1fr) repeat(3, minmax(0, 1fr)); align-items: center; gap: 16px; margin: 0 var(--pad); padding: 24px 0 32px; border-top: 1px solid var(--line); }
    .pick h2 { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    .pick a { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 0 20px; border: 1px solid var(--line-strong); border-radius: 12px; background: rgb(var(--stage-rgb) / 0.6); text-decoration: none; font-weight: 800; font-size: 20px; letter-spacing: -0.01em; transition: border-color 120ms var(--ease), background-color 120ms var(--ease); }
    .pick a img { width: 28px; height: 28px; object-fit: contain; }

    /* The four promises: one quiet band, not four cards. */
    .promise { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 24px var(--pad) 0; border: 1px solid var(--line); border-radius: 20px; background: var(--panel); }
    .promise div { padding: 32px 28px; }
    .promise div + div { border-left: 1px solid var(--line); }
    .promise svg { width: 30px; height: 30px; fill: none; stroke: var(--brand); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; margin-bottom: 18px; }
    .promise h3 { font-size: 20px; font-weight: 800; letter-spacing: -0.01em; margin-bottom: 6px; }
    .promise p { font-size: 15px; color: var(--dim); }

    .devices { padding: clamp(72px, 10vw, 150px) var(--pad) 0; }
    .devices > h2, .how h2, .soon h2, .close h2 { font-size: clamp(34px, 4.6vw, 68px); font-weight: 800; line-height: 1; letter-spacing: -0.035em; }
    .devices > h2 { margin-bottom: 40px; }
    /* One card per device, lit by the same picture as the hero. */
    .cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
    .cards article { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 24px; background: var(--stage); overflow: hidden; scroll-margin-top: 24px; }
    .cards article:target { border-color: var(--brand); }
    .cards .art { position: relative; aspect-ratio: 4 / 3; }
    .cards .art img { width: 100%; height: 100%; object-fit: cover; object-position: 100% 50%; }
    .cards .art::after { content: ""; position: absolute; inset: 0; background: linear-gradient(0deg, var(--stage) 0%, rgb(var(--stage-rgb) / 0) 40%); }
    .cards h3 { position: relative; margin-top: -20px; padding: 0 28px; font-size: clamp(30px, 3vw, 46px); font-weight: 800; line-height: 1; letter-spacing: -0.03em; }
    .cards .models { padding: 8px 28px 0; color: var(--dim); font-size: 15px; }
    .cards ul { list-style: none; margin-top: 24px; padding: 0 28px 12px; }
    .cards li { padding: 16px 0; border-top: 1px solid var(--line); color: var(--dim); font-size: 15px; }
    .cards li strong { display: block; margin-bottom: 2px; color: var(--ink); font-size: 18px; font-weight: 800; letter-spacing: -0.01em; }
    .erase { color: var(--danger); font-weight: 600; }
    .erase::before { content: ""; display: inline-block; width: 1em; height: 1em; margin-right: 0.35em; vertical-align: -0.14em; background: currentColor; -webkit-mask: var(--warn) center / contain no-repeat; mask: var(--warn) center / contain no-repeat; }
    .devices { --warn: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3.5L22 20.5H2z'/%3E%3Cpath d='M12 10v5M12 17.8v.2'/%3E%3C/svg%3E"); }

    /* How it works: three steps on the left choose the app screen on the right. */
    .how { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); align-items: center; gap: clamp(32px, 5vw, 80px); padding: clamp(72px, 10vw, 150px) 0 0 var(--pad); scroll-margin-top: 24px; }
    .how h2 { font-size: clamp(30px, 3.4vw, 50px); }
    .steps { list-style: none; margin-top: 36px; counter-reset: step; }
    .steps li { counter-increment: step; }
    .steps button { display: grid; grid-template-columns: 1.4em minmax(0, 1fr); column-gap: 14px; width: 100%; padding: 20px 0 20px 22px; border: 0; border-left: 3px solid var(--line); background: none; color: var(--dim); font: inherit; font-size: 15px; text-align: left; cursor: pointer; transition: border-color 160ms var(--ease); }
    .steps button::before { content: counter(step); grid-row: 1 / span 2; font-size: 36px; font-weight: 800; line-height: 1; letter-spacing: -0.03em; color: var(--dim); }
    .steps button strong { color: var(--ink); font-size: 22px; font-weight: 800; letter-spacing: -0.015em; }
    .steps button span { grid-column: 2; }
    .steps button.on { border-left-color: var(--brand); }
    .steps button.on::before { color: var(--brand); }
    .how .shot { position: relative; aspect-ratio: 1440 / 912; border-radius: 20px 0 0 20px; overflow: hidden; border: 1px solid var(--line); border-right: 0; box-shadow: 0 40px 120px rgba(245, 196, 0, 0.1); }
    .how .shot img { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; transition: opacity 260ms ease; }
    .how .shot img.on { opacity: 1; }

    .soon { padding: clamp(72px, 10vw, 150px) var(--pad) 0; }
    .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px 64px; margin-top: 40px; }
    .pair div { padding-top: 24px; border-top: 1px solid var(--line); scroll-margin-top: 24px; }
    .pair h3 { margin-bottom: 10px; font-size: clamp(24px, 2.4vw, 34px); font-weight: 800; line-height: 1.1; letter-spacing: -0.02em; }
    .pair p { max-width: 30em; color: var(--dim); }
    .next { margin-top: 40px; max-width: 46em; color: var(--dim); }

    .close { padding: clamp(96px, 13vw, 200px) var(--pad); text-align: center; background: radial-gradient(46% 60% at 50% 100%, rgba(245, 196, 0, 0.16), rgba(245, 196, 0, 0) 70%); }
    .close h2 { font-size: clamp(44px, 7.4vw, 124px); letter-spacing: -0.045em; line-height: 0.94; margin-bottom: 40px; }
    .close .fine { max-width: 44em; margin: 24px auto 0; }

    footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px; padding: 28px var(--pad); border-top: 1px solid var(--line); color: var(--dim); font-size: 15px; }
    footer nav { display: flex; flex-wrap: wrap; gap: 4px; }
    footer nav a { padding: 10px 12px; border-radius: 8px; text-decoration: none; font-weight: 600; }
    footer .legal { flex-basis: 100%; font-size: 13px; }

    @media (hover: hover) and (pointer: fine) {
      .top nav a:hover, footer nav a:hover { background: rgba(244, 241, 234, 0.08); color: var(--ink); }
      .btn:hover { background: rgba(244, 241, 234, 0.1); }
      .btn.primary:hover { background: #ffd21f; }
      .pick a:hover { border-color: var(--brand); background: rgba(245, 196, 0, 0.08); }
    }

    @media (max-width: 900px) {
      .hero { min-height: 0; }
      /* On a narrow screen the image sits under the pitch instead of behind it. */
      .hero-art { position: relative; order: 3; overflow: hidden; }
      .hero-art::after { background: linear-gradient(0deg, var(--stage) 0%, rgb(var(--stage-rgb) / 0) 30%), linear-gradient(180deg, var(--stage) 0%, rgb(var(--stage-rgb) / 0) 22%); }
      .hero { grid-template-rows: auto auto auto auto; }
      .pick { order: 4; grid-template-columns: minmax(0, 1fr); }
      .top nav a:first-child { display: none; }
      .pitch { max-width: none; padding-top: 48px; padding-bottom: 24px; }
      .promise { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .promise div:nth-child(3) { border-left: 0; }
      .promise div:nth-child(n + 3) { border-top: 1px solid var(--line); }
      .cards { grid-template-columns: minmax(0, 1fr); }
      .how { grid-template-columns: minmax(0, 1fr); padding-right: var(--pad); }
      .how .shot { border-radius: 16px; border-right: 1px solid var(--line); }
      .pair { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 520px) {
      .promise { grid-template-columns: minmax(0, 1fr); }
      .promise div + div { border-left: 0; border-top: 1px solid var(--line); }
      .btn { width: 100%; }
    }
    @media (prefers-reduced-motion: reduce) {
      html { scroll-behavior: auto; }
      .btn, .pick a, .steps button, .how .shot img { transition: none; }
      .btn:active { transform: none; }
    }
    @media (forced-colors: active) {
      .btn.primary { border-color: ButtonText; }
      .erase::before { background: CanvasText; }
    }

    /* Three hero images, one per device, stacked and crossfaded by the device row. */
    .hero-art img { position: absolute; inset: 0; opacity: 0; transition: opacity 900ms ease; }
    .hero-art img.on { opacity: 1; }
    .pick a { position: relative; overflow: hidden; }
    .pick a.on { border-color: var(--brand); }
    /* A thin bar fills while that device is on show, so the rotation is not a surprise. */
    .pick a::after { content: ""; position: absolute; left: 0; bottom: 0; height: 3px; width: 100%; background: var(--brand); transform: scaleX(0); transform-origin: left; }
    .pick.rotating a.on::after { animation: fill var(--hold, 6s) linear forwards; }
    @keyframes fill { to { transform: scaleX(1); } }
    @media (max-width: 900px) {
      .hero-art { aspect-ratio: 1792 / 1008; width: 166%; margin-left: -66%; }
      .hero-art img { width: 100%; height: 100%; margin-left: 0; }
      .hero-art::after { left: 39.8%; }
    }
    @media (prefers-reduced-motion: reduce) {
      .hero-art img { transition: none; }
      .pick.rotating a.on::after { animation: none; }
    }`;

/** The full new site. Served at /preview until it replaces the coming-soon page. */
function getNewSitePage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark">
  <meta name="robots" content="noindex">
  <title>bootible: unbox it, play it</title>
  <meta name="description" content="bootible sets up the device you game on. Pick your apps, emulators and settings, see what will change, and it does the install.">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="preload" href="/fonts/archivo-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin>
  <style>
${NEW_SITE_STYLES}
  </style>
</head>
<body>
  <div class="hero">
    <!-- One hero image per device. The device row below switches between them. -->
    <div class="hero-art" aria-hidden="true">
      <img class="on" data-device="ally" src="/hero-ally.webp" alt="" width="1792" height="1008">
      <img data-device="deck" src="/hero-deck.webp" alt="" width="1792" height="1008">
      <img data-device="thor" src="/hero-thor.webp" alt="" width="1792" height="1008">
    </div>

    <header class="top">
      <a class="brand" href="/" aria-label="bootible home">
        <img src="/app-icon-32.svg" alt="" width="32" height="32">
        <span>bootible</span>
      </a>
      <nav aria-label="Site">
        <a href="#how">How it works</a>
        <a href="https://docs.bootible.dev">Docs</a>
        <a href="https://github.com/bootible/bootible">GitHub</a>
      </nav>
    </header>

    <div class="pitch">
      <h1>Unbox it.<br><span>Play it.</span></h1>
      <p class="sub">bootible does the hour in between. Pick your apps, emulators and settings, see what will change, and it does the install.</p>
      <div class="actions">
        <a class="btn primary" href="https://github.com/bootible/bootible/releases">Download bootible</a>
        <a class="btn" href="#browser">Set up in your browser</a>
      </div>
      <p class="fine">For Windows, Linux and Android. Pre-release. No account needed.</p>
    </div>

    <div class="pick">
      <h2>Choose your device</h2>
      <a class="on" href="#ally" data-device="ally"><img src="/rog.png" alt="" width="28" height="28"><span>ROG Ally</span></a>
      <a href="#deck" data-device="deck"><img src="/steamdeck.png" alt="" width="28" height="28"><span>Steam Deck</span></a>
      <a href="#thor" data-device="thor"><img src="/android.png" alt="" width="28" height="28"><span>AYN Thor <small>Preview</small></span></a>
    </div>
  </div>

  <main>
    <section class="promise" aria-label="What to expect">
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10M4 12h10M4 18h6"/><path d="M16 15l2.5 2.5L22 13"/></svg>
        <h3>You choose</h3>
        <p>Everything is a tick box. Nothing goes on that you did not pick.</p>
      </div>
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>
        <h3>See it first</h3>
        <p>bootible shows the full list before it changes anything.</p>
      </div>
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/><path d="M3 3l18 18"/></svg>
        <h3>No account</h3>
        <p>An account is optional. It only adds saving your setups.</p>
      </div>
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14"/></svg>
        <h3>Open source</h3>
        <p>You can <a href="https://github.com/bootible/bootible">read what it does</a> before you run it.</p>
      </div>
    </section>

    <section class="devices" aria-labelledby="devices-title">
      <h2 id="devices-title">Your device, your way in</h2>
      <div class="cards">
        <article id="ally">
          <div class="art"><img src="/hero-ally.webp" alt="" width="1792" height="1008" loading="lazy"></div>
          <h3>ROG Ally</h3>
          <p class="models">Ally, Ally X and Xbox Ally. Windows 11.</p>
          <ul>
            <li><strong>On the Ally itself</strong>Install bootible, choose, press one button. It adds to what is there and erases nothing.</li>
            <li><strong>From a PC, with a USB stick</strong>bootible copies your setup onto a stick. Run it on the Ally. It erases nothing.</li>
            <li><strong>A clean install, from a USB stick</strong>The stick reinstalls Windows with your setup on top. <span class="erase">This erases the device.</span> bootible says so before it writes the stick.</li>
          </ul>
        </article>
        <article id="deck">
          <div class="art"><img src="/hero-deck.webp" alt="" width="1792" height="1008" loading="lazy"></div>
          <h3>Steam Deck</h3>
          <p class="models">Deck and Deck OLED. SteamOS.</p>
          <ul>
            <li><strong>On the Deck itself</strong>Install bootible, choose, press one button. It adds to what is there and erases nothing.</li>
            <li><strong>From a PC, with a USB stick</strong>bootible copies your setup onto a stick. Run it on the Deck in Desktop Mode. SteamOS and your games stay as they are.</li>
            <li><strong>A clean install, from a USB stick</strong>The stick reinstalls SteamOS with your setup on top. <span class="erase">This erases the device,</span> games included. bootible says so before it writes the stick.</li>
          </ul>
        </article>
        <article id="thor">
          <div class="art"><img src="/hero-thor.webp" alt="" width="1792" height="1008" loading="lazy"></div>
          <h3>AYN Thor <small>Preview</small></h3>
          <p class="models">Thor and Thor Lite. Android.</p>
          <ul>
            <li><strong>On the Thor itself</strong>Install bootible, choose, press one button. It adds to what is there and erases nothing.</li>
            <li><strong>From a PC, by cable or wireless</strong>Choose at the PC, connect the Thor by USB cable or over Wi-Fi, press Go. It erases nothing.</li>
          </ul>
        </article>
      </div>
    </section>

    <section class="how" id="how" aria-labelledby="how-title">
      <div class="copy">
        <h2 id="how-title">Three steps, whichever way you set up.</h2>
        <ol class="steps">
          <li><button type="button" class="on" data-shot="platform" aria-pressed="true"><strong>Pick your device</strong><span>bootible knows what each one needs.</span></button></li>
          <li><button type="button" data-shot="apps" aria-pressed="false"><strong>Tick what you want</strong><span>Apps, game launchers, emulators, streaming, password managers, remote access and clean-up.</span></button></li>
          <li><button type="button" data-shot="configure" aria-pressed="false"><strong>See the list, then say yes</strong><span>Nothing changes on your device until you confirm.</span></button></li>
        </ol>
      </div>
      <div class="shot" aria-hidden="true">
        <img class="on" data-shot="platform" src="/app-platform-dark.webp" alt="" width="1440" height="912" loading="lazy">
        <img data-shot="apps" src="/app-apps-dark.webp" alt="" width="1440" height="912" loading="lazy">
        <img data-shot="configure" src="/app-configure-dark.webp" alt="" width="1440" height="912" loading="lazy">
      </div>
    </section>

    <section class="soon" aria-labelledby="soon-title">
      <h2 id="soon-title">On the way</h2>
      <div class="pair">
        <div id="browser">
          <h3>Set up in your browser</h3>
          <p>Build your setup on this site, download one file, and open it on the device. No commands to type.</p>
        </div>
        <div>
          <h3>Set up over your network</h3>
          <p>No cable and no stick. Today the app can already find a device on your network and check its setup.</p>
        </div>
      </div>
      <p class="next">Also coming: gaming PCs, more handhelds, shared setups, a back-up before a wipe, and offline mode. <a href="https://docs.bootible.dev">The docs</a> list what each device supports today.</p>
    </section>

    <section class="close" aria-labelledby="close-title">
      <h2 id="close-title">Spend the first hour playing.</h2>
      <a class="btn primary" href="https://github.com/bootible/bootible/releases">Download bootible</a>
      <p class="fine">For Windows, Linux and Android, on a PC or on the handheld itself. macOS is on the way.</p>
    </section>
  </main>

  <footer>
    <span>The missing first hour for your gaming device.</span>
    <nav aria-label="Links">
      <a href="https://docs.bootible.dev">Docs</a>
      <a href="https://github.com/bootible/bootible">GitHub</a>
      <a href="https://ko-fi.com/gavinmcfall">Support on Ko-fi</a>
    </nav>
    <p class="legal">bootible is not affiliated with ASUS, Valve or AYN.</p>
  </footer>
  <script>
    // The device row drives the hero image: it rotates on its own until the
    // visitor points at a device, and never rotates with reduced motion.
    (function () {
      var row = document.querySelector(".pick");
      var links = [].slice.call(row.querySelectorAll("a[data-device]"));
      var shots = [].slice.call(document.querySelectorAll(".hero-art img"));
      var hold = 6000;
      var at = 0;
      var timer = null;
      function show(i) {
        at = i;
        links.forEach(function (a, n) { a.classList.toggle("on", n === i); });
        shots.forEach(function (img) { img.classList.toggle("on", img.dataset.device === links[i].dataset.device); });
      }
      function stop() {
        clearInterval(timer);
        timer = null;
        row.classList.remove("rotating");
      }
      links.forEach(function (a, i) {
        a.addEventListener("mouseenter", function () { stop(); show(i); });
        a.addEventListener("focus", function () { stop(); show(i); });
        a.addEventListener("click", function () { stop(); show(i); });
      });
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      row.style.setProperty("--hold", hold + "ms");
      row.classList.add("rotating");
      timer = setInterval(function () { show((at + 1) % links.length); }, hold);
    })();
    // The three steps choose which app screen is on show.
    (function () {
      var steps = [].slice.call(document.querySelectorAll(".steps button"));
      var shots = [].slice.call(document.querySelectorAll(".how .shot img"));
      function show(step) {
        steps.forEach(function (b) {
          b.classList.toggle("on", b === step);
          b.setAttribute("aria-pressed", b === step ? "true" : "false");
        });
        shots.forEach(function (img) { img.classList.toggle("on", img.dataset.shot === step.dataset.shot); });
      }
      steps.forEach(function (b) {
        b.addEventListener("mouseenter", function () { show(b); });
        b.addEventListener("focus", function () { show(b); });
        b.addEventListener("click", function () { show(b); });
      });
    })();
  </script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Handle root path - landing page for browsers, redirect CLI to /deck
    if (path === '/' || path === '') {
      if (isBrowser(request)) {
        // To launch the new site, serve getNewSitePage() here and drop its noindex tag.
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
