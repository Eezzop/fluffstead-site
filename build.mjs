// Zero-dependency static site build: templates + data/*.json -> dist/
// Usage: node build.mjs            (build)
//        node build.mjs --report   (build and print the page weight report)
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, cpSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, extname, relative, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { GA_MEASUREMENT_ID, GA_PLACEHOLDER, GA_ALLOWED_HOSTS, GAME_ANALYTICS_LIVE } from './src/analytics.config.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DIST = join(ROOT, 'dist');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const json = p => JSON.parse(read(p));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const site = json('data/site.json');
export const nav = json('data/nav.json');
export const pets = json('data/pets.json').species;
const patchNotesData = json('data/patch-notes.json');
export const patchNotes = patchNotesData.entries;
export const patchNext = patchNotesData.next;
export const faq = json('data/faq.json').items;

// ---------------------------------------------------------------- analytics (Google Analytics 4, consent-gated, off while the ID is the placeholder)
// `--ga-id=G-XXXXXXXXXX` builds a local preview with another ID (and writes a matching vercel.json: rebuild without the flag afterwards).
export function analyticsState(id = GA_MEASUREMENT_ID, gameLive = GAME_ANALYTICS_LIVE, hosts = GA_ALLOWED_HOSTS) {
  if (id === GA_PLACEHOLDER) return { enabled: false, id: '', gameLive: !!gameLive, hosts: [] };
  if (!/^G-[A-Z0-9]{6,12}$/.test(id)) throw new Error('GA_MEASUREMENT_ID must look like G-XXXXXXXXXX: ' + id);
  return { enabled: true, id, gameLive: !!gameLive, hosts };
}
// preview-only flags: --ga-id=G-... and --ga-hosts=127.0.0.1 (the loader refuses every other host; see consent.js)
const arg = n => { const a = process.argv.find(x => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : null; };
let GA = analyticsState(arg('ga-id') || GA_MEASUREMENT_ID, GAME_ANALYTICS_LIVE, arg('ga-hosts') ? arg('ga-hosts').split(',') : GA_ALLOWED_HOSTS);

// ---------------------------------------------------------------- templating
function render(tpl, vars) {
  return tpl
    .replace(/\{\{\{\s*(\w+)\s*\}\}\}/g, (_, k) => (k in vars ? vars[k] : (() => { throw new Error('missing var ' + k); })()))
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (k in vars ? esc(vars[k]) : (() => { throw new Error('missing var ' + k); })()));
}

// ---------------------------------------------------------------- data renderers
const RARITY_ORDER = ['common', 'rare', 'epic', 'legendary'];
const RARITY_NOTE = {
  common: 'Friendly first friends. You will meet these early.',
  rare: 'A little harder to find, with a bit more going on.',
  epic: 'Showy and uncommon. A joy when one hatches.',
  legendary: 'The rarest friends on the ranch.',
};
const STAGE_NAMES = ['baby', 'young', 'adult', 'elder'];
// the game's rarity language (idle-game/index.html RSTARS + .tc/.tr/.te/.tl): 1 to 4 filled stars in a rarity colour
const RSTARS = { common: 1, rare: 2, epic: 3, legendary: 4 };
const RCLS = { common: 'tc', rare: 'tr', epic: 'te', legendary: 'tl' };
export function starsHtml(r) {
  const n = RSTARS[r], label = `${r[0].toUpperCase() + r.slice(1)}, ${n} star${n > 1 ? 's' : ''}`;
  return `<span class="stars ${RCLS[r]}" role="img" aria-label="${label}">${'<svg class="i fill" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-star"/></svg>'.repeat(n)}</span>`;
}

function petCard(p) {
  const stages = STAGE_NAMES.map((s, i) =>
    `<li><img src="/img/stages/${p.id}-${i}.webp" alt="" width="48" height="48" loading="lazy" decoding="async"${i ? ' class="sil"' : ''}><span>${s}</span></li>`).join('');
  return `<article class="pet" id="${p.id}">
<img class="pet-img" src="/img/pets/${p.id}.webp" alt="${esc(p.name)}, a ${esc(p.kind)}" width="160" height="160" loading="lazy" decoding="async">
<h3>${esc(p.name)} ${starsHtml(p.rarity)}</h3>
<p>${esc(p.text)}</p>
<ol class="stages" aria-label="Growth stages of ${esc(p.name)}">${stages}</ol>
</article>`;
}

function petsGrid() {
  return RARITY_ORDER.map(r => {
    const list = pets.filter(p => p.rarity === r);
    return `<section class="rarity" aria-labelledby="r-${r}">
<h2 id="r-${r}">${r[0].toUpperCase() + r.slice(1)} ${starsHtml(r)} <small>${list.length} species</small></h2>
<p class="lede">${RARITY_NOTE[r]}</p>
<div class="pet-grid">${list.map(petCard).join('\n')}</div>
</section>`;
  }).join('\n');
}

function collectGrid() {
  return `<ul class="mini-pets" aria-label="All 25 species">${pets.map(p =>
    `<li><a href="/pets/#${p.id}" aria-label="${esc(p.name)}"><img src="/img/stages/${p.id}-0.webp" alt="" width="48" height="48" loading="lazy" decoding="async"></a></li>`).join('')}</ul>`;
}

function nextHtml() {
  const n = patchNotesData.next;
  if (!n) return '';
  return `<section class="next" aria-labelledby="h-next">
<h2 id="h-next">${esc(n.title)}</h2>
<p class="lede">${esc(n.note)}</p>
<ul class="next-list">${n.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>
</section>`;
}

const GROUP_LABEL = { new: 'New', improved: 'Improved', fixed: 'Fixed', coming: 'Coming' };
const GROUP_ICON = { new: 'sparkle', improved: 'grow', fixed: 'check', coming: 'clock' };
// One patch-note entry: a word from the devs, then only the groups that have items (empty categories are never shown),
// then an optional closed "Details" fold for the technical bits.
export function renderEntry(e) {
  const groups = (e.groups || []).filter(g => g.items && g.items.length && GROUP_LABEL[g.type]).map(g =>
    `<section class="grp"><h3><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${GROUP_ICON[g.type]}"/></svg>${GROUP_LABEL[g.type]}</h3>
<ul>${g.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></section>`).join('\n');
  const details = e.details && e.details.length
    ? `<details class="fold"><summary>Details</summary><ul>${e.details.map(i => `<li>${esc(i)}</li>`).join('')}</ul></details>` : '';
  return `<article class="note">
<header><time datetime="${e.date}">${e.date}</time>${e.version ? ` <span>${esc(e.version)}</span>` : ''}</header>
<h2>${esc(e.title)}</h2>
${e.devNote ? `<p class="dev-label">A word from the devs</p>\n<p class="dev">${esc(e.devNote)}</p>` : ''}
${groups}
${details}
</article>`;
}

function patchNotesHtml() {
  return patchNotes.map(renderEntry).join('\n');
}

function faqHtml(ga) {
  return faq.map((f, i) => `<details class="qa"${i === 0 ? ' open' : ''}><summary>${esc(f.q)}</summary><p>${esc(ga.enabled && f.aAnalytics ? f.aAnalytics : ga.gameLive && f.aGameLive ? f.aGameLive : f.a).replace(/support@fluffstead\.com/g, '<a href="mailto:support@fluffstead.com">support@fluffstead.com</a>')}</p></details>`).join('\n');
}

function navHtml(currentId) {
  const items = nav.primary.filter(i => i.enabled !== false).map(i =>
    `<li><a href="${i.href}"${i.id === currentId ? ' aria-current="page"' : ''}>${esc(i.label)}</a></li>`).join('');
  return `<ul id="site-menu" class="menu-list">${items}</ul>`;
}

// Cache policy (vercel.json): see the headers below. REVALIDATE for code and HTML, LONG for pictures and the font.
export const REVALIDATE = 'public, max-age=0, must-revalidate', LONG = 'public, max-age=86400, stale-while-revalidate=604800';
/** URL of a long-cached file with ?v=<first 10 hex of its sha256>: a new picture under the same name is never served stale. */
function asset(url) {
  const f = join(ROOT, url.startsWith('/world/') ? '' : 'public', url.slice(1));
  return existsSync(f) ? `${url}?v=${createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 10)}` : url;
}

// Footer = the closing scene of the page: a full-height window onto the world (home page: the live 3D world shows through, see main.js
// setFooter; other pages, no JS, reduced motion, no WebGL: the poster still of the same scene), with the final CTA card on top and the
// links on one glass panel at the bottom. Links are grouped (Game, Legal, Contact), short labels; local links come from data/nav.json
// (footer[].group), the play link and the contact address from data/site.json. "Cookie settings" belongs to src/js/consent.js (it binds
// [data-cookie-settings] and un-hides the parent on the production host); it is rendered only when analytics is on.
// No social links until the site allows external hosts.
const FOOT_GROUPS = [['game', 'Game'], ['legal', 'Legal'], ['contact', 'Contact']];
function footerHtml(ga) {
  const li = (href, label) => `<li><a href="${href}">${esc(label)}</a></li>`;
  const local = g => nav.footer.filter(i => i.enabled !== false && i.group === g).map(i => li(i.href, i.label)).join('');
  const lists = {
    game: li(site.playUrl, 'Play free') + local('game'),
    legal: local('legal') + (ga.enabled ? '<li hidden><button class="linkbtn" type="button" data-cookie-settings>Cookie settings</button></li>' : ''),
    contact: li('mailto:' + site.email, site.email),
  };
  const cols = FOOT_GROUPS.map(([g, label]) => `<div class="foot-col fc-${g}"><h2 class="foot-h">${label}</h2><ul>${lists[g]}</ul></div>`).join('\n');
  return `<footer class="site-footer" id="site-footer">
<picture class="foot-poster" aria-hidden="true"><source media="(max-width: 859px)" srcset="${asset('/world/posters/footer-portrait.webp')}" width="750" height="1334"><img src="${asset('/world/posters/footer.webp')}" alt="" width="1600" height="900" loading="lazy" decoding="async"></picture>
<section class="final" aria-labelledby="h-final">
<h2 id="h-final">Come back inside.</h2>
<p>Free, right in your browser.</p>
<p><a class="btn primary big" href="${site.playUrl}">Play free in your browser</a></p>
</section>
<div class="foot-links">
<nav class="foot-nav" aria-label="Footer">
${cols}
</nav>
<p class="foot-fine"><span>&copy; ${new Date().getFullYear()} Fluffstead</span> <span class="ai">${esc(site.aiSentence)}</span></p>
</div>
</footer>`;
}

function trailerBlock() {
  if (!site.trailerUrl) return '';
  return `<p class="trailer"><a class="btn ghost" href="${esc(site.trailerUrl)}">Watch the trailer</a></p>`;
}

// ---------------------------------------------------------------- pages
const PAGES = [
  { path: '/', file: 'home', nav: 'home', title: 'Fluffstead | A cosy pet-collecting game you play in your browser', desc: site.description, importmap: true, ld: true, home: true },
  { path: '/pets/', file: 'pets', nav: 'pets', title: 'Pets | Fluffstead', desc: 'Meet all 25 Fluffstead species, from common to legendary: what they make, what they love to eat and how they grow from baby to elder.' },
  { path: '/how-to-play/', file: 'how-to-play', nav: 'how-to-play', title: 'How to play | Fluffstead', desc: 'Short tips for your first days on the ranch: hatching, bonding, dressing up, cooking, the daily market, letters and playing offline.' },
  { path: '/patch-notes/', file: 'patch-notes', nav: 'patch-notes', title: 'Patch notes | Fluffstead', desc: 'What changed in Fluffstead, newest first.' },
  { path: '/faq/', file: 'faq', nav: 'faq', title: 'FAQ | Fluffstead', desc: 'Honest answers: is it free, where is my save, cloud save, offline play, devices, ads, AI art and how to reach us.' },
  { path: '/privacy/', file: 'privacy', nav: 'privacy', title: 'Privacy | Fluffstead', desc: 'What Fluffstead and this website do and do not collect.' },
  { path: '/terms/', file: 'terms', nav: 'terms', title: 'Terms of use | Fluffstead', desc: 'Plain-language terms of use for Fluffstead.' },
  { path: '/404.html', file: '404', nav: '', title: 'Page not found | Fluffstead', desc: 'This page does not exist.', noindex: true, out: '404.html' },
];
export { PAGES };

function jsonLd() {
  return `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'VideoGame',
    name: site.name,
    url: site.url + '/',
    description: site.description,
    image: site.url + site.shareImage,
    genre: ['Casual', 'Idle', 'Pet collecting'],
    gamePlatform: 'Web browser',
    applicationCategory: 'Game',
    operatingSystem: 'Any',
    inLanguage: 'en',
    isAccessibleForFree: true,
    playMode: 'SinglePlayer',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR', url: site.playUrl },
  })}</script>`;
}

const IMPORTMAP = JSON.stringify({ imports: { three: '/vendor/three/three.bundle.min.js' } });
export const importMapHash = 'sha256-' + createHash('sha256').update(IMPORTMAP).digest('base64');

function worldEntry() {
  for (const f of ['index.js', 'world.js', 'src/index.js', 'src/world.js']) if (existsSync(join(ROOT, 'world', f))) return '/world/' + f;
  return '';
}

function stripMissingPosters(html) {
  // posters come from world/posters/N.webp; until they exist the gradient behind each beat is the placeholder
  return html.replace(/(<figure class="poster" aria-hidden="true">)<img src="(\/world\/posters\/\d\.webp)"[^>]*>(<\/figure>)/g,
    (m, a, src, c) => (existsSync(join(ROOT, src)) ? m : a + c));
}

// privacy.html is one template; these pieces switch with the analytics state so the page always says what the site really does
function privacyVars(ga) {
  const on = ga.enabled, game = on && ga.gameLive;
  const scope = {
    scope_name: game ? 'website and game' : 'website',
    scope_sites: game ? 'this website and to the game at play.fluffstead.com' : 'this website',
    scope_use: game ? 'the website and the game are used' : 'the website is used',
    scope_extra: game ? '\n  <li><b>In the game:</b> the question appears after your first hatch and 3 pets, or after about 2 minutes of play. Your answer is stored on each device, and the game\'s analytics cookies belong to play.fluffstead.com only, separate from this website\'s.</li>' : '',
    scope_choice: game
      ? 'on this website, use "Cookie settings" in the footer. In the game, open the Settings board in the world and its Privacy tab ("Share usage data"). Each place remembers your choice in your browser storage. Choosing Decline stops the measurement at once and removes the analytics cookies of that site.'
      : 'use "Cookie settings" in the footer. Your choice is remembered in your browser storage. Choosing Decline stops the measurement at once and removes the analytics cookies.',
  };
  return {
    privacy_website: on ? render(read('src/pages/_privacy-website-on.html'), scope) : read('src/pages/_privacy-website-off.html'),
    privacy_game_track: game ? '' : ', and the game does not track you',
    privacy_game_clause: game ? 'no advertising or profiling (visit statistics are separate, only if you accept, see "Analytics")' : 'no device identifiers, no analytics, no advertising or profiling',
    privacy_processors_extra: on ? `\n  <li><b>Google Analytics</b> (only if you accept): visit statistics for ${game ? 'this website and the game' : 'this website'}.</li>` : '',
    privacy_delete: read(`src/pages/_privacy-delete-${ga.gameLive ? 'game' : 'email'}.html`),
    privacy_export: ga.gameLive ? 'with "Copy save" (Settings board, Account tab, "This device").' : 'with the export button in the mailbox settings.',
    privacy_signout: ga.gameLive ? 'in the Settings board, Account tab.' : 'in the game, open the mailbox, then "Save my ranch".',
  };
}

export function buildPage(pg, layout, ga = GA) {
  const body = stripMissingPosters(render(read(`src/pages/${pg.file}.html`), {
    pets_grid: petsGrid(), collect_grid: collectGrid(), patch_notes: patchNotesHtml(), patch_next: nextHtml(), faq_list: faqHtml(ga),
    play_url: site.playUrl, email: site.email, trailer: trailerBlock(), pet_count: String(pets.length), ai_sentence: site.aiSentence,
    ...privacyVars(ga),
  }));
  const canonical = site.url + (pg.path === '/404.html' ? '/' : pg.path);
  const head = [
    pg.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${canonical}">`,
    `<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(site.name)}">`,
    `<meta property="og:title" content="${esc(pg.title)}"><meta property="og:description" content="${esc(pg.desc)}">`,
    `<meta property="og:url" content="${canonical}"><meta property="og:image" content="${site.url + site.shareImage}">`,
    '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">',
    `<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(pg.title)}">`,
    `<meta name="twitter:description" content="${esc(pg.desc)}"><meta name="twitter:image" content="${site.url + site.shareImage}">`,
    pg.importmap ? `<script type="importmap">${IMPORTMAP}</script>` : '',
    pg.ld ? jsonLd() : '',
  ].filter(Boolean).join('\n');
  return render(layout, {
    sprite: read('src/templates/sprite.html'), title: pg.title, description: pg.desc, head, nav: navHtml(pg.nav), footer: footerHtml(ga), content: body,
    body_class: pg.home ? 'home' : 'inner', play_url: site.playUrl, body_attrs: pg.home && worldEntry() ? ` data-world="${worldEntry()}"` : '',
    analytics: ga.enabled ? `<script defer src="/js/consent.js" data-ga-id="${ga.id}" data-ga-hosts="${ga.hosts.join(',')}"></script>` : '',
    main_script: pg.home ? '<script type="module" src="/js/main.js"></script>' : '<script type="module" src="/js/page.js"></script>',
  });
}

// ---------------------------------------------------------------- assets
function minifyCss(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{};,>])\s*/g, '$1').replace(/;}/g, '}').replace(/:\s+/g, ':').trim();
}

function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    statSync(p).isDirectory() ? out.push(...walk(p)) : out.push(p);
  }
  return out;
}

// llms.txt (llmstxt.org convention): generated from data/ and PAGES so it never drifts from the site. Not a page, so not in the sitemap.
export function buildLlmsTxt() {
  const abs = path => {
    if (!PAGES.some(p => p.path === path && !p.noindex)) throw new Error('llms.txt links to a page that is not built: ' + path);
    return site.url + path;
  };
  const latest = patchNotes[0];
  const lines = [
    `# ${site.name}`, '',
    `> ${site.description}`, '',
    site.tagline, '',
    site.aiSentence, '',
    '## Game', '',
    `- [Play ${site.name}](${site.playUrl}): the game itself, free in your browser`,
    `- [${site.name} website](${abs('/')}): about the game`, '',
    '## Pets', '',
    `- [All ${pets.length} species](${abs('/pets/')}): ${pets.map(p => p.name).join(', ')}`, '',
    '## Help', '',
    `- [How to play](${abs('/how-to-play/')}): short tips for your first days on the ranch`,
    `- [FAQ](${abs('/faq/')}): common questions answered plainly`,
    `- [Patch notes](${abs('/patch-notes/')}): what changed, newest first. Latest: ${latest.title} (${latest.date})`, '',
    '## Legal', '',
    `- [Privacy](${abs('/privacy/')}): what the game and this website do and do not collect`,
    `- [Terms of use](${abs('/terms/')}): plain-language terms`,
    `- Contact: ${site.email}`, '',
    '## Optional', '',
    `- [Sitemap](${site.url}/sitemap.xml): every page of this website`, '',
  ];
  return lines.join('\n');
}

export function build() {
  // empty dist/ instead of removing the folder itself: on Windows another process (a preview server, a shell) may hold the folder open
  mkdirSync(DIST, { recursive: true });
  for (const n of readdirSync(DIST)) rmSync(join(DIST, n), { recursive: true, force: true });
  const layout = read('src/templates/layout.html');

  for (const pg of PAGES) {
    const html = buildPage(pg, layout);
    const out = pg.out ? join(DIST, pg.out) : join(DIST, pg.path, 'index.html');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, html);
  }

  // static assets
  if (existsSync(join(ROOT, 'public'))) cpSync(join(ROOT, 'public'), DIST, { recursive: true });
  if (existsSync(join(ROOT, 'vendor'))) cpSync(join(ROOT, 'vendor'), join(DIST, 'vendor'), { recursive: true });
  // world/ is built by another agent: copy it as is (without notes and dev folders) when present
  const worldSrc = join(ROOT, 'world');
  if (existsSync(worldSrc)) {
    cpSync(worldSrc, join(DIST, 'world'), {
      recursive: true,
      filter: s => /[\\/]posters[\\/]/.test(s) || !(/[\\/](node_modules|\.git|tools|tests)([\\/]|$)/.test(s) || /\.(md|py|log|mjs|html)$/.test(s) || /[\\/]package\.json$/.test(s)),
    });
  }
  // css + js (consent.js only ships when analytics is on)
  mkdirSync(join(DIST, 'css'), { recursive: true });
  writeFileSync(join(DIST, 'css', 'site.css'), minifyCss(read('src/css/site.css')));
  cpSync(join(ROOT, 'src', 'js'), join(DIST, 'js'), { recursive: true, filter: s => GA.enabled || !/[\\/]consent\.js$/.test(s) });

  // robots + sitemap
  const indexable = PAGES.filter(p => !p.noindex);
  writeFileSync(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${site.url}/sitemap.xml\n`);
  writeFileSync(join(DIST, 'llms.txt'), buildLlmsTxt());
  writeFileSync(join(DIST, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    indexable.map(p => `  <url><loc>${site.url}${p.path}</loc></url>`).join('\n') + `\n</urlset>\n`);

  // vercel.json is generated so that the CSP always carries the hash of the import map
  writeVercelJson();
  return checkLinks();
}

// The Google hosts below are added to the CSP only while analytics is on (a real GA_MEASUREMENT_ID), and nothing else changes.
export const GA_CSP = {
  script: ['https://www.googletagmanager.com'],
  connect: ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'],
  img: ['https://*.google-analytics.com', 'https://*.googletagmanager.com'],
};
export function buildCsp(ga = GA) {
  const add = k => (ga.enabled ? ' ' + GA_CSP[k].join(' ') : '');
  return [
    "default-src 'self'", `script-src 'self' '${importMapHash}' 'wasm-unsafe-eval'${add('script')}`, "style-src 'self'",
    `img-src 'self' data: blob:${add('img')}`, "media-src 'self' data: blob:", "font-src 'self'", `connect-src 'self' data: blob:${add('connect')}`,
    "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ].join('; ');
}

export function writeVercelJson() {
  const csp = buildCsp();
  const cfg = {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    outputDirectory: 'dist',
    cleanUrls: false,
    trailingSlash: true,
    // the old game-domain legal URLs are used by the Google OAuth consent screen: keep them alive
    redirects: [
      { source: '/privacy.html', destination: '/privacy/', statusCode: 301 },
      { source: '/terms.html', destination: '/terms/', statusCode: 301 },
    ],
    headers: [
      { source: '/(.*)', headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
      ] },
      { source: '/llms.txt', headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }] },
      { source: '/', headers: [{ key: 'Cache-Control', value: REVALIDATE }] },
      { source: '/(.*)/', headers: [{ key: 'Cache-Control', value: REVALIDATE }] },
      // Code and anything coupled to it is revalidated on every load (ETag, a 304 costs one round trip): the HTML, CSS, JS (site, world
      // module, vendored three.js), JSON and the 3D models (the world code plays clips that live in them). URLs are not fingerprinted, so
      // any caching here would let a returning visitor mix a fresh file with a stale one after a deploy (e.g. new consent.js + old CSS).
      { source: '/(.*)\\.(css|js|mjs|json|glb|txt|xml)', headers: [{ key: 'Cache-Control', value: REVALIDATE }] },
      // Pictures and the font cannot break the page when stale; a picture that changes under the same URL gets ?v=<content hash> (asset()).
      { source: '/(img|fonts)/(.*)', headers: [{ key: 'Cache-Control', value: LONG }] },
      { source: '/world/posters/(.*)\\.(webp|png)', headers: [{ key: 'Cache-Control', value: LONG }] },
      { source: '/(og-image.png|favicon-32.png|favicon-48.png|icon-192.png|apple-touch-icon.png)', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] },
    ],
  };
  writeFileSync(join(ROOT, 'vercel.json'), JSON.stringify(cfg, null, 2) + '\n');
}

// ---------------------------------------------------------------- link checker + weight report
export function listHtml() { return walk(DIST).filter(f => f.endsWith('.html')); }

export function resolveInternal(href, fromFile) {
  let u = href.split('#')[0].split('?')[0];
  if (!u) return null;
  let rel;
  if (u.startsWith('/')) rel = u.slice(1);
  else rel = posix.join(relative(DIST, dirname(fromFile)).split('\\').join('/'), u);
  const cands = [join(DIST, rel), join(DIST, rel, 'index.html')];
  return cands.find(c => existsSync(c) && statSync(c).isFile()) || false;
}

export function checkLinks() {
  const problems = [];
  for (const f of listHtml()) {
    const html = readFileSync(f, 'utf8');
    for (const m of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
      const u = m[1];
      if (/^(https?:|mailto:|data:|#)/.test(u)) continue;
      if (u.startsWith('/world/')) continue; // owned by the world build, may not exist yet
      if (resolveInternal(u, f) === false) problems.push(`${relative(DIST, f)}: broken ${u}`);
    }
    // in-page anchors
    for (const m of html.matchAll(/\bhref="#([^"]+)"/g)) {
      if (!new RegExp(`id="${m[1]}"`).test(html)) problems.push(`${relative(DIST, f)}: missing anchor #${m[1]}`);
    }
  }
  return problems;
}

const gz = buf => gzipSync(buf, { level: 9 }).length;

export function weights() {
  const rows = [];
  const css = readFileSync(join(DIST, 'css', 'site.css'));
  const jsFiles = walk(join(DIST, 'js')).map(f => readFileSync(f));
  const jsGz = jsFiles.reduce((a, b) => a + gz(b), 0);
  for (const f of listHtml()) {
    const html = readFileSync(f);
    const home = /js\/main\.js/.test(html.toString());
    const mainJs = home ? jsGz : gz(readFileSync(join(DIST, 'js', 'page.js'))) + gz(readFileSync(join(DIST, 'js', 'nav.js')));
    rows.push({ page: '/' + relative(DIST, f).split('\\').join('/').replace(/index\.html$/, ''), htmlGz: gz(html), cssGz: gz(css), jsGz: mainJs, totalGz: gz(html) + gz(css) + mainJs });
  }
  const imgDir = join(DIST, 'img');
  const imgBytes = existsSync(imgDir) ? walk(imgDir).reduce((a, f) => a + statSync(f).size, 0) : 0;
  const fontDir = join(DIST, 'fonts');
  const fontBytes = existsSync(fontDir) ? walk(fontDir).filter(f => f.endsWith('.woff2')).reduce((a, f) => a + statSync(f).size, 0) : 0;
  const worldDir = join(DIST, 'world');
  const worldBytes = existsSync(worldDir) ? walk(worldDir).reduce((a, f) => a + statSync(f).size, 0) : 0;
  return { rows, imgBytes, fontBytes, worldBytes, vendorBytes: walk(join(DIST, 'vendor')).reduce((a, f) => a + statSync(f).size, 0) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = build();
  if (problems.length) { console.error('Link problems:\n' + problems.join('\n')); process.exit(1); }
  const w = weights();
  console.log('Built', PAGES.length, 'pages into dist/');
  if (process.argv.includes('--report')) {
    console.log('page'.padEnd(18), 'html', 'css', 'js', 'total (gzip, bytes)');
    for (const r of w.rows) console.log(r.page.padEnd(18), String(r.htmlGz).padStart(6), String(r.cssGz).padStart(6), String(r.jsGz).padStart(6), String(r.totalGz).padStart(7));
    console.log(`font ${(w.fontBytes / 1024).toFixed(0)} KB (woff2, preloaded, not in the gzip columns), images ${(w.imgBytes / 1024).toFixed(0)} KB, vendor three ${(w.vendorBytes / 1024).toFixed(0)} KB (lazy), world ${(w.worldBytes / 1024).toFixed(0)} KB`);
  }
}
