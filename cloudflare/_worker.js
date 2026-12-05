/**
 * Bootible - Cloudflare Pages Function
 *
 * Routes:
 *   /rog, /deck, /android (and their -beta forms)
 *               -> Retirement notice for the old one-line setup commands
 *   /docs       -> Redirect to docs.bootible.dev
 *   /           -> Landing page (browser) or help text (CLI)
 *   /*.png      -> Static assets (served by Pages)
 */

const NOTICE_LINES = [
  'The bootible one-line setup commands have been retired.',
  'bootible is now an app: there is no config repository to set up.',
  'Get it from https://bootible.dev',
];

/**
 * The old commands pipe the response straight into a shell
 * (curl ... | bash, irm ... | iex), so each retired route answers 200 with a
 * short script in that shell which prints the notice and stops. An error
 * status would leave curl -f with nothing to show.
 */
const RETIRED_ROUTES = {
  '/rog': 'powershell',
  '/deck': 'bash',
  '/android': 'bash',
};

function retirementScript(shell) {
  const lines = ['', ...NOTICE_LINES, ''];
  if (shell === 'powershell') {
    return `${lines.map(line => `Write-Host '${line}'`).join('\n')}\n`;
  }
  return `#!/bin/bash\n${lines.map(line => `echo '${line}'`).join('\n')}\nexit 1\n`;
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
  return `Bootible - setup for gaming handhelds

${NOTICE_LINES.join('\n')}

More info: https://github.com/bootible/bootible
`;
}

/**
 * Landing page HTML
 */
function getLandingPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Bootible - One-liner setup for gaming handhelds</title>
  <meta name="description" content="Bootible automates the setup of Steam Deck, ROG Ally X, Android handhelds, and other gaming devices with a single command.">
  <link rel="icon" type="image/png" href="/favicon.png">
  <style>
    :root {
      --bg-dark: #0d1117;
      --bg-card: #161b22;
      --bg-card-hover: #1c2128;
      --accent: #58a6ff;
      --accent-glow: rgba(88, 166, 255, 0.3);
      --text-primary: #f0f6fc;
      --text-secondary: #8b949e;
      --text-muted: #6e7681;
      --border: #30363d;
      --success: #3fb950;
      --gradient-start: #8b5cf6;
      --gradient-end: #1a1a2e;
    }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
      background: linear-gradient(180deg, var(--gradient-start) 0%, var(--gradient-end) 100%);
      color: var(--text-primary);
      min-height: 100vh;
      line-height: 1.6;
    }
    .container { max-width: 900px; margin: 0 auto; padding: 40px 20px; }
    .hero { text-align: center; padding: 60px 0 40px; }
    .logo {
      width: 140px;
      height: 140px;
      margin-bottom: 24px;
      filter: drop-shadow(0 0 30px var(--accent-glow));
      animation: float 3s ease-in-out infinite;
    }
    @keyframes float {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-10px); }
    }
    .hero h1 {
      font-size: 3.5rem;
      font-weight: 700;
      margin-bottom: 16px;
      background: linear-gradient(135deg, var(--text-primary) 0%, var(--accent) 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
    }
    .tagline { font-size: 1.4rem; color: rgba(255, 255, 255, 0.85); margin-bottom: 40px; }
    .callout {
      background: rgba(255, 255, 255, 0.1);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 12px;
      padding: 16px 24px;
      margin-bottom: 40px;
      display: flex;
      align-items: center;
      gap: 16px;
    }
    .callout-icon { font-size: 1.5rem; flex-shrink: 0; }
    .callout-content { flex: 1; }
    .callout-title { font-weight: 600; margin-bottom: 4px; }
    .callout-text { color: rgba(255, 255, 255, 0.75); font-size: 0.9rem; }
    .callout-link { color: #ffffff; text-decoration: none; font-weight: 600; white-space: nowrap; }
    .callout-link:hover { text-decoration: underline; }
    .features { margin-bottom: 60px; }
    .features h2 { text-align: center; font-size: 2rem; margin-bottom: 32px; color: var(--text-primary); }
    .feature-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; }
    @media (max-width: 800px) { .feature-grid { grid-template-columns: repeat(2, 1fr); } }
    .feature {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 24px;
      text-align: center;
      transition: border-color 0.3s ease;
    }
    .feature:hover { border-color: var(--accent); }
    .feature-icon { font-size: 2rem; margin-bottom: 12px; }
    .feature-title { font-weight: 600; margin-bottom: 8px; }
    .feature-desc { color: var(--text-secondary); font-size: 0.9rem; }
    .info {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 32px;
      margin-bottom: 40px;
    }
    .info h3 { font-size: 1.3rem; margin-bottom: 16px; display: flex; align-items: center; gap: 10px; }
    .info p { color: var(--text-secondary); margin-bottom: 12px; }
    .info a { color: var(--accent); text-decoration: none; font-weight: 600; }
    .info a:hover { text-decoration: underline; }
    footer { text-align: center; padding: 40px 0; border-top: 1px solid var(--border); }
    footer a { color: var(--accent); text-decoration: none; transition: opacity 0.2s ease; }
    footer a:hover { opacity: 0.8; }
    .footer-links { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
    .github-link, .kofi-link {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      padding: 12px 24px;
      border-radius: 8px;
      color: var(--text-primary);
      font-weight: 500;
      transition: all 0.2s ease;
    }
    .github-link:hover { background: var(--bg-card-hover); border-color: var(--accent); }
    .kofi-link:hover { background: var(--bg-card-hover); border-color: #ff5e5b; }
    .github-link svg, .kofi-link svg { width: 20px; height: 20px; fill: currentColor; }
    @media (max-width: 600px) {
      .hero h1 { font-size: 2.5rem; }
      .tagline { font-size: 1.1rem; }
      .logo { width: 100px; height: 100px; }
    }
  </style>
</head>
<body>
  <div class="container">
    <section class="hero">
      <img src="/bootible-dark.png" alt="Bootible Logo" class="logo">
      <h1>Bootible</h1>
      <p class="tagline">Setup for gaming handhelds</p>
    </section>

    <div class="callout">
      <span class="callout-icon">📖</span>
      <div class="callout-content">
        <div class="callout-title">New to Bootible?</div>
        <div class="callout-text">Read the documentation to understand what gets installed.</div>
      </div>
      <a href="https://docs.bootible.dev" class="callout-link">Read the Docs →</a>
    </div>

    <section class="info">
      <h3>bootible is now an app</h3>
      <p>The one-line setup commands have been retired, along with the private config repository they needed. Choose what you want in the app and it sets the device up.</p>
      <p><a href="https://github.com/bootible/bootible/releases">Download the Windows app (pre-release) →</a></p>
    </section>

    <section class="features">
      <h2>What You Get</h2>
      <div class="feature-grid">
        <div class="feature">
          <div class="feature-icon">🧩</div>
          <div class="feature-title">Apps & Tools</div>
          <div class="feature-desc">Discord, Spotify, browsers, and more</div>
        </div>
        <div class="feature">
          <div class="feature-icon">🎮</div>
          <div class="feature-title">Gaming</div>
          <div class="feature-desc">Steam, launchers, Decky Loader</div>
        </div>
        <div class="feature">
          <div class="feature-icon">📡</div>
          <div class="feature-title">Streaming</div>
          <div class="feature-desc">Moonlight, Chiaki, Sunshine</div>
        </div>
        <div class="feature">
          <div class="feature-icon">👾</div>
          <div class="feature-title">Emulation</div>
          <div class="feature-desc">EmuDeck, RetroArch</div>
        </div>
        <div class="feature">
          <div class="feature-icon">🔐</div>
          <div class="feature-title">Passwords</div>
          <div class="feature-desc">1Password, Bitwarden</div>
        </div>
        <div class="feature">
          <div class="feature-icon">🔄</div>
          <div class="feature-title">Cloud Sync</div>
          <div class="feature-desc">Save games, configs, dotfiles</div>
        </div>
        <div class="feature">
          <div class="feature-icon">🚀</div>
          <div class="feature-title">Optimization</div>
          <div class="feature-desc">Debloat, tweaks, performance</div>
        </div>
        <div class="feature">
          <div class="feature-icon">🌐</div>
          <div class="feature-title">Remote Access</div>
          <div class="feature-desc">SSH, Tailscale, RDP</div>
        </div>
      </div>
    </section>

    <footer>
      <div class="footer-links">
        <a href="https://github.com/bootible/bootible" class="github-link">
          <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/>
          </svg>
          View on GitHub
        </a>
        <a href="https://ko-fi.com/gavinmcfall" class="kofi-link">
          <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path d="M23.881 8.948c-.773-4.085-4.859-4.593-4.859-4.593H.723c-.604 0-.679.798-.679.798s-.082 7.324-.022 11.822c.164 2.424 2.586 2.672 2.586 2.672s8.267-.023 11.966-.049c2.438-.426 2.683-2.566 2.658-3.734 4.352.24 7.422-2.831 6.649-6.916zm-11.062 3.511c-1.246 1.453-4.011 3.976-4.011 3.976s-.121.119-.31.023c-.076-.057-.108-.09-.108-.09-.443-.441-3.368-3.049-4.034-3.954-.709-.965-1.041-2.7-.091-3.71.951-1.01 3.005-1.086 4.363.407 0 0 1.565-1.782 3.468-.963 1.904.82 1.832 3.011.723 4.311zm6.173.478c-.928.116-1.682.028-1.682.028V7.284h1.77s1.971.551 1.971 2.638c0 1.913-.985 2.667-2.059 3.015z"/>
          </svg>
          Support on Ko-fi
        </a>
      </div>
    </footer>
  </div>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Handle root path - landing page for browsers, help text for CLI
    if (path === '/' || path === '') {
      if (isBrowser(request)) {
        return new Response(getLandingPage(), {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=3600',
          },
        });
      }
      return new Response(getPlainTextHelp(), {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    // Redirect old /docs to new docs site
    if (path === '/docs') {
      return Response.redirect('https://docs.bootible.dev', 301);
    }

    // Retired one-line setup commands, including the old '-beta' aliases
    const routeKey = path.endsWith('-beta') ? path.slice(0, -'-beta'.length) : path;
    const shell = RETIRED_ROUTES[routeKey];
    if (shell) {
      return new Response(retirementScript(shell), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
        },
      });
    }

    // Static assets - let Pages serve them
    return env.ASSETS.fetch(request);
  },
};
