// Build tests: node --test tests/build.test.mjs   (zero dependencies)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { safeArea } from '../src/js/story.js';
import { renderEntry, build, weights, PAGES, site, nav, pets, patchNotes, patchNext, faq, importMapHash } from '../build.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const read = p => readFileSync(p, 'utf8');
const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
let problems;
before(() => { problems = build(); });

const htmlFiles = () => walk(DIST).filter(f => f.endsWith('.html'));
const textOf = html => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ');

test('every internal link and asset resolves', () => { assert.deepEqual(problems, []); });

test('every page is built and the sitemap lists all indexable pages', () => {
  for (const p of PAGES) assert.ok(existsSync(p.out ? join(DIST, p.out) : join(DIST, p.path, 'index.html')), p.path);
  const sm = read(join(DIST, 'sitemap.xml'));
  for (const p of PAGES.filter(p => !p.noindex)) assert.ok(sm.includes(`<loc>${site.url}${p.path}</loc>`), 'sitemap misses ' + p.path);
  assert.ok(!sm.includes('404'));
  assert.match(read(join(DIST, 'robots.txt')), /Sitemap: https:\/\/www\.fluffstead\.com\/sitemap\.xml/);
});

test('data schemas: patch notes (devNote + groups, no empty categories)', () => {
  assert.equal(patchNotes.length, 1, 'one launch entry: "first publication"');
  assert.equal(patchNotes[0].title, 'First publication');
  assert.ok(patchNext && patchNext.note === 'Planned, not promised.' && patchNext.items.length >= 3, 'what is next block');
  let prev = '9999';
  for (const e of patchNotes) {
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(e.date <= prev, 'newest first'); prev = e.date;
    assert.ok(typeof e.title === 'string' && e.title.length > 3);
    assert.ok(typeof e.devNote === 'string' && e.devNote.split(/(?<=[.!?])\s+/).length <= 3, 'devNote is at most 3 sentences');
    assert.ok(Array.isArray(e.groups) && e.groups.length >= 1);
    let n = 0;
    for (const g of e.groups) {
      assert.ok(['new', 'improved', 'fixed', 'coming'].includes(g.type), 'group type ' + g.type);
      assert.ok(Array.isArray(g.items) && g.items.length >= 1, 'no empty group in the data: ' + g.type);
      for (const i of g.items) { assert.ok(typeof i === 'string' && i.split(/\s+/).length <= 14 && i.length <= 40, 'one short line: ' + i); n++; }
    }
    assert.ok(n >= 5 && n <= 8, 'entry has 5-8 bullets, has ' + n);
    if (e.details) assert.ok(Array.isArray(e.details) && e.details.every(d => typeof d === 'string'));
  }
});

test('patch note rendering: empty categories never appear, details closed by default', () => {
  const html = renderEntry({ date: '2027-01-01', title: 'Test', devNote: 'Hello.', groups: [{ type: 'new', items: ['One thing'] }, { type: 'fixed', items: [] }, { type: 'improved' }], details: ['x'] });
  assert.ok(html.includes('>New</h3>') || /<\/svg>New<\/h3>/.test(html));
  assert.ok(!/Fixed|Improved|Coming/.test(html), 'empty groups are not rendered');
  assert.ok(/<details class="fold"><summary>Details<\/summary>/.test(html) && !/<details[^>]*open/.test(html));
  assert.ok(!/A word from the devs/.test(renderEntry({ date: '2027-01-01', title: 'T', groups: [] })), 'no devNote, no intro');
  const page = read(join(DIST, 'patch-notes', 'index.html'));
  assert.ok(page.includes('A word from the devs') && !/Fixed<\/h3>|Improved<\/h3>|Coming<\/h3>/.test(page));
});

test('data schemas: pets', () => {
  assert.equal(pets.length, 25);
  assert.equal(new Set(pets.map(p => p.id)).size, 25);
  const count = r => pets.filter(p => p.rarity === r).length;
  assert.deepEqual([count('common'), count('rare'), count('epic'), count('legendary')], [10, 7, 5, 3]);
  const PROD = { fluff: 'fluff', egg: 'eggs', milk: 'milk', feather: 'feathers', nectar: 'nectar' };
  for (const p of pets) {
    assert.ok(PROD[p.product], p.id + ' product');
    assert.ok(['sweet', 'savory', 'green', 'creamy'].includes(p.favourite), p.id + ' favourite');
    assert.ok(p.text.includes(PROD[p.product]), p.id + ' text mentions its product');
    assert.ok(p.text.toLowerCase().includes(p.favourite), p.id + ' text mentions its favourite taste');
    assert.ok(p.text.split(/\s+/).length <= 12, p.id + ' card line is at most 12 words');
    for (const f of [`img/pets/${p.id}.webp`, ...[0, 1, 2, 3].map(i => `img/stages/${p.id}-${i}.webp`)]) assert.ok(existsSync(join(ROOT, 'public', f)), f);
  }
});

test('data schemas: faq, nav, site', () => {
  assert.ok(faq.length >= 8 && faq.length <= 10, 'faq has 8-10 items, has ' + faq.length);
  for (const f of faq) { assert.ok(f.q.endsWith('?')); assert.ok(f.a.length > 20); assert.ok(f.a.split(/(?<=[.!?])\s+/).length <= 2 && f.a.split(/\s+/).length <= 25, 'FAQ answer is at most 2 short sentences: ' + f.q); }
  const ids = nav.primary.map(i => i.id);
  assert.equal(new Set(ids).size, ids.length);
  const community = nav.primary.find(i => i.id === 'community');
  assert.ok(community && community.enabled === false, 'community slot exists and is disabled');
  for (const i of [...nav.primary, ...nav.footer]) assert.match(i.href, /^\/[a-z-]*\/?$/);
  const home = read(join(DIST, 'index.html'));
  assert.ok(!home.includes('href="/community/"'), 'disabled community link is not rendered');
  assert.equal(site.playUrl, 'https://play.fluffstead.com');
  assert.equal(site.email, 'support@fluffstead.com');
});

test('no external hosts in HTML attributes, CSS or JS', () => {
  const allowedHosts = ['play.fluffstead.com', 'www.fluffstead.com'];
  for (const f of htmlFiles()) {
    const html = read(f);
    for (const m of html.matchAll(/\b(?:src|href|action|poster|data-world)="(https?:\/\/[^"]+)"/g)) {
      const host = new URL(m[1]).host;
      assert.ok(allowedHosts.includes(host), `${relative(DIST, f)} references ${m[1]}`);
    }
    assert.ok(!/<link[^>]+href="https?:\/\/(?!www\.fluffstead\.com)/.test(html), 'no external <link>');
    assert.ok(!/<script[^>]+src="https?:/.test(html), 'no external script');
    assert.ok(!/<(iframe|form|object|embed)\b/.test(html), 'no iframe/form/object/embed');
  }
  const code = walk(DIST).filter(f => /\.(css|js)$/.test(f) && !/[\\/]vendor[\\/]/.test(f));
  for (const f of code) {
    const urls = [...read(f).matchAll(/https?:\/\/[^\s"'`)\\]+/g)].map(m => m[0]);
    for (const u of urls) assert.ok(allowedHosts.includes(new URL(u).host), `${relative(DIST, f)} contains ${u}`);
  }
});

test('AdSense ownership without ad code: ads.txt is the single expected line, the account meta tag is on every page, no ad script', () => {
  const ads = read(join(DIST, 'ads.txt'));
  assert.equal(ads, 'google.com, pub-9917544700181286, DIRECT, f08c47fec0942fa0\n');
  // the dev server (same MIME map as the Vercel default for .txt) must serve it as text/plain
  assert.match(read(join(ROOT, 'scripts', 'serve.mjs')), /'\.txt': 'text\/plain/);
  for (const f of htmlFiles()) {
    const html = read(f);
    assert.equal((html.match(/<meta name="google-adsense-account" content="ca-pub-9917544700181286">/g) || []).length, 1, 'adsense meta tag in ' + relative(DIST, f));
    assert.ok(!/adsbygoogle|googlesyndication|pagead2|data-ad-client|data-ad-slot/i.test(html), 'no ad script or slot in ' + relative(DIST, f));
  }
});

test('only support@fluffstead.com appears as an e-mail address', () => {
  const files = [...walk(DIST).filter(f => /\.(html|css|js|xml|txt)$/.test(f) && !/[\\/]vendor[\\/]/.test(f)), ...walk(join(ROOT, 'data'))];
  for (const f of files) for (const m of read(f).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) assert.equal(m[0], 'support@fluffstead.com', f);
});

test('page weights: initial HTML+CSS+JS stays far below 150 KB gzip', () => {
  const w = weights();
  for (const r of w.rows) assert.ok(r.totalGz < 150 * 1024, `${r.page} ${r.totalGz}`);
  const home = w.rows.find(r => r.page === '/');
  assert.ok(home.totalGz < 40 * 1024, 'home initial payload is ' + home.totalGz);
  for (const f of walk(join(DIST, 'img'))) assert.ok(statSync(f).size < 130 * 1024, f);
});

test('every page: structure, SEO and wording rules', () => {
  const titles = new Set();
  for (const f of htmlFiles()) {
    const html = read(f), name = relative(DIST, f);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<meta name="viewport"/);
    const title = html.match(/<title>(.*?)<\/title>/)[1]; assert.ok(!titles.has(title), 'unique title ' + name); titles.add(title);
    assert.match(html, /<meta name="description" content="[^"]{20,}"/);
    if (name !== '404.html') { assert.match(html, /<link rel="canonical" href="https:\/\/www\.fluffstead\.com\//); assert.match(html, /og:image/); assert.match(html, /twitter:card/); }
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1, 'one h1 in ' + name);
    assert.match(html, /<a class="skip" href="#main">/);
    assert.ok((html.match(/<main\b/g) || []).length === 1 && /<header\b/.test(html) && /<footer\b/.test(html) && /<nav\b/.test(html));
    for (const m of html.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /\balt="/, 'img alt: ' + m[0].slice(0, 80));
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'duplicate ids in ' + name);
    const text = textOf(html);
    assert.ok(!/[\u2014\u2013]/.test(text), 'no em/en dash in visible text of ' + name);
    assert.ok(!/\bkids?\b|\bchildren\b/i.test(text), 'no kids wording in ' + name);
    assert.ok(!/coming soon/i.test(text), 'no coming soon filler in ' + name);
    assert.ok(!/\b(reviews?|awards?|rated|players? love|million|downloads)\b/i.test(text), 'no invented social proof in ' + name);
    assert.ok(!/\p{Extended_Pictographic}/u.test(text), 'no emoji in ' + name);
  }
  const foot = read(join(DIST, 'index.html'));
  assert.ok(foot.includes('Art and models are made with AI-assisted tools and scripts.'));
  assert.ok(foot.includes('mailto:support@fluffstead.com'));
});

test('home: promise, CTA, JSON-LD without ratings, play link', () => {
  const html = read(join(DIST, 'index.html'));
  assert.ok(html.includes('Hatch tiny friends. Grow a cosy ranch.'));
  assert.ok(html.includes('Play free in your browser'));
  assert.ok(html.includes('href="https://play.fluffstead.com"'));
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld['@type'], 'VideoGame');
  assert.ok(!/aggregateRating|ratingValue|"review"/i.test(JSON.stringify(ld)));
  assert.equal((html.match(/data-beat="/g) || []).length, 8);
  for (const id of ['top', 'hatch', 'raise', 'dress', 'build', 'unwind', 'collect', 'play']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(!/AI-assisted/.test(html.slice(0, html.indexOf('class="after"'))), 'AI sentence is not in the hero story');
});

test('privacy and terms keep the original text, fixed links, support contact', () => {
  const pr = read(join(DIST, 'privacy', 'index.html')), te = read(join(DIST, 'terms', 'index.html'));
  assert.ok(pr.includes('Delete my account and data') && pr.includes('Supabase') && pr.includes('mailto:support@fluffstead.com'));
  assert.ok(te.includes('Fluffstead is provided') && te.includes('mailto:support@fluffstead.com'));
  assert.ok(pr.includes('href="/terms/"') && te.includes('href="/privacy/"'));
  assert.ok(!pr.includes('href="terms.html"') && !te.includes('href="privacy.html"'));
});

test('privacy: no ads on the website, ownership tag explained, future game ads announced, no ad script', () => {
  const pr = read(join(DIST, 'privacy', 'index.html'));
  for (const s of ['This website (www.fluffstead.com)', 'There is no advertising on this website', 'ads.txt', 'Ads in the game (later)', 'This page will be updated before that happens', 'Today the game shows no real ads']) assert.ok(pr.includes(s), s);
  assert.ok(!/adsbygoogle|googlesyndication|pagead2/i.test(pr));
});

test('vercel.json: security headers, output dir, CSP carries the import-map hash and no frame-ancestors', () => {
  const cfg = JSON.parse(read(join(ROOT, 'vercel.json')));
  assert.equal(cfg.outputDirectory, 'dist');
  const h = Object.fromEntries(cfg.headers[0].headers.map(x => [x.key, x.value]));
  assert.ok(h['Content-Security-Policy'].includes(importMapHash));
  assert.ok(!/frame-ancestors/.test(h['Content-Security-Policy']));
  assert.match(h['Content-Security-Policy'], /default-src 'self'/);
  assert.match(h['Content-Security-Policy'], /img-src 'self' data: blob:/);
  assert.equal(h['X-Content-Type-Options'], 'nosniff');
  assert.ok(h['Referrer-Policy'] && h['Permissions-Policy']);
  const home = read(join(DIST, 'index.html'));
  const map = home.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
  assert.equal('sha256-' + createHash('sha256').update(map).digest('base64'), importMapHash);
});

test('vercel.json: old /privacy.html and /terms.html (OAuth consent links) redirect 301 to the new legal pages', () => {
  const cfg = JSON.parse(read(join(ROOT, 'vercel.json')));
  for (const [from, to] of [['/privacy.html', '/privacy/'], ['/terms.html', '/terms/']]) {
    const r = (cfg.redirects || []).find(x => x.source === from);
    assert.ok(r, `redirect for ${from}`);
    assert.equal(r.destination, to);
    assert.equal(r.statusCode, 301);
    assert.ok(existsSync(join(DIST, to.slice(1), 'index.html')), `${to} is built`);
  }
});

// colour contrast (WCAG AA 4.5:1) for the palette pairs actually used by text
const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
test('contrast: text pairs meet 4.5:1, rarity stars 3:1, buttons and header worst cases', () => {
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  const v = n => css.match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))[1];
  const pairs = [['ink', 'bg'], ['ink', 'card'], ['dim', 'bg'], ['dim', 'card'], ['dim', 'sand'], ['sage-d', 'bg'], ['sage-d', 'card'], ['sage-d', 'sage-l'], ['ink', 'sage-l'], ['ink', 'peach-l'], ['dim', 'peach-l'], ['dim', 'sage-l'], ['dim', 'blue-l'], ['ink', 'blue-l'], ['ink', 'sand'], ['focus', 'bg']];
  for (const [f, b] of pairs) assert.ok(ratio(v(f), v(b)) >= 4.5, `${f} on ${b}: ${ratio(v(f), v(b)).toFixed(2)}`);
  // game-style buttons: label colour on BOTH halves of every two-tone gradient
  for (const halves of [['#f1e7d4', '#e5d7bf'], ['#f7b797', '#ec9373']]) for (const h of halves) assert.ok(ratio(v('ink-btn'), h) >= 4.5, `button label on ${h}: ${ratio(v('ink-btn'), h).toFixed(2)}`);
  assert.ok(css.includes('#f7b797 0 56%, #ec9373 56% 100%') && css.includes('#f1e7d4 0 56%, #e5d7bf 56% 100%'), 'buttons use the game gradients');
  // rarity stars are graphics: 3:1 on the card and on the page
  for (const t of ['tc', 'tr', 'te', 'tl']) for (const b of ['card', 'bg']) assert.ok(ratio(v(t), v(b)) >= 3, `star ${t} on ${b}: ${ratio(v(t), v(b)).toFixed(2)}`);
  // header: frosted cream pills. Worst-case backdrops are black and white; ink must stay >= 4.5:1 on the blended pill
  const rgb = css.match(/--glass-rgb:\s*(\d+) (\d+) (\d+)/).slice(1).map(Number), a = Number(css.match(/--glass-a:\s*([\d.]+)/)[1]);
  const hex = c => '#' + c.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
  for (const back of [[0, 0, 0], [255, 255, 255], [43, 53, 99], [200, 120, 80]]) {
    const blended = hex(rgb.map((x, i) => x * a + back[i] * (1 - a)));
    assert.ok(ratio(v('ink'), blended) >= 4.5, `header ink over backdrop ${back}: ${ratio(v('ink'), blended).toFixed(2)}`);
  }
  assert.ok(a >= 0.85, 'glass alpha stays high enough');
  assert.ok(!/\.site-header\s*\{[^}]*background:\s*(var\(--bg\)|#)/.test(css), 'header has no solid band');
  assert.match(css, /\.glass\s*\{[^}]*backdrop-filter/);
});

test('motion: reduced-motion path exists in CSS and JS', () => {
  assert.match(read(join(ROOT, 'src', 'css', 'site.css')), /prefers-reduced-motion/);
  assert.match(read(join(ROOT, 'src', 'js', 'main.js')), /prefers-reduced-motion: reduce/);
});

test('world contract: when world/ exists its entry exports createWorld', () => {
  for (const f of ['index.js', 'world.js', 'src/index.js']) {
    const p = join(ROOT, 'world', f);
    if (existsSync(p)) { assert.match(read(p), /createWorld/); return; }
  }
});

test('game visual language: stars for rarity, no text rarity labels, game buttons', () => {
  const html = read(join(DIST, 'pets', 'index.html'));
  const cards = [...html.matchAll(/<article class="pet" id="(\w+)">[\s\S]*?<\/article>/g)];
  assert.equal(cards.length, 25);
  const N = { common: 1, rare: 2, epic: 3, legendary: 4 };
  for (const [card, id] of cards) {
    const p = pets.find(x => x.id === id);
    const m = card.match(/<span class="stars (t\w)" role="img" aria-label="([^"]+)">((?:<svg[^>]*><use href="#i-star"\/><\/svg>)+)<\/span>/);
    assert.ok(m, id + ' has stars');
    assert.equal((m[3].match(/<svg/g) || []).length, N[p.rarity], id + ' star count');
    assert.match(m[2], new RegExp('^' + p.rarity, 'i'));
  }
  assert.ok(!/class="rar\b/.test(html), 'no text rarity chips');
  assert.ok(html.includes('<symbol id="i-star"'), 'star symbol in the sprite');
  for (const f of htmlFiles()) assert.ok(!/class="btn ghost"[^>]*style=/.test(read(f)));
});

test('patch notes page carries the first publication and the "What\'s next" block; home does not', () => {
  const pn = read(join(DIST, 'patch-notes', 'index.html')), home = read(join(DIST, 'index.html'));
  assert.ok(pn.includes('First publication') && pn.includes("What's next"));
  assert.ok(pn.includes('Planned, not promised.'));
  assert.equal((pn.match(/<article class="note">/g) || []).length, 1);
  assert.ok(!/id="h-next"/.test(home), 'home no longer has the What\'s next block');
});

test('header logo is the egg avatar; favicons exist; old game icon is gone', () => {
  const home = read(join(DIST, 'index.html'));
  assert.ok(home.includes('src="/img/logo-96.webp"'));
  for (const f of ['img/logo-96.webp', 'img/logo-192.webp', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png', 'icon-192.png']) assert.ok(existsSync(join(DIST, f)), f);
  assert.ok(!existsSync(join(DIST, 'icon.svg')));
  for (const f of htmlFiles()) assert.ok(!read(f).includes('icon.svg'), f);
});

test('footer: still runner scene, big final CTA, links, AI sentence, contact', () => {
  for (const f of htmlFiles()) {
    const html = read(f);
    assert.ok(/<div class="runner" id="runner" aria-hidden="true">/.test(html) && /<canvas class="runner-canvas">/.test(html), 'runner scene ' + relative(DIST, f));
    assert.ok(/<a class="btn primary big" href="https:\/\/play\.fluffstead\.com">Play free in your browser<\/a>/.test(html), 'final CTA ' + relative(DIST, f));
    assert.ok(html.includes('mailto:support@fluffstead.com') && html.includes('AI-assisted'));
  }
});

test('home gallery and bento: real captures, lazy, budgeted', () => {
  const home = read(join(DIST, 'index.html'));
  const gal = home.match(/<div class="gallery">([\s\S]*?)<\/div>/)[1];
  const imgs = [...gal.matchAll(/<img [^>]*src="([^"]+)"[^>]*>/g)];
  assert.ok(imgs.length >= 7, 'gallery has ' + imgs.length);
  for (const m of imgs) { assert.match(m[0], /loading="lazy"/); assert.match(m[0], /alt="[^"]{10,}"/); assert.ok(existsSync(join(DIST, m[1])), m[1]); }
  assert.equal((home.match(/<li class="b-/g) || []).length, 5, 'bento has 5 tiles');
  const shots = walk(join(DIST, 'img', 'shots')).reduce((a, f) => a + statSync(f).size, 0);
  assert.ok(shots <= (228 + 300) * 1024, 'screenshots budget: ' + Math.round(shots / 1024) + ' KB');
  assert.match(read(join(ROOT, 'src', 'css', 'site.css')), /\.bento li:hover/);
  assert.match(read(join(ROOT, 'src', 'css', 'site.css')), /prefers-reduced-motion: no-preference\) \{\s*html\.reveal/);
});

test('no nested boxes: no card background/border inside another card surface', () => {
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  for (const gone of ['.pet-art', '.rar-', '.tiles', '.peek-grid', '.mini-pets a { display: grid; place-items: center; min-height: 54px; background']) assert.ok(!css.includes(gone), 'removed: ' + gone);
  assert.ok(!/\.pet\s*\{[^}]*border:/.test(css) && !/\.tip\s*\{[^}]*border:/.test(css) && !/\.note\s*\{[^}]*border:/.test(css));
});

test('mobile layout: every beat declares a panel position, compact panels, free region maths', () => {
  const home = read(join(DIST, 'index.html'));
  const pos = [...home.matchAll(/data-beat="(\d)" data-pos="(top|bottom)"/g)].map(m => m[2]);
  assert.deepEqual(pos, ['top', 'top', 'top', 'top', 'top', 'top', 'bottom', 'bottom'], 'panel positions per beat');
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  assert.match(css, /@media \(max-width: 859px\) \{\s*\.beat \{ align-items: flex-start/);
  assert.match(css, /\.beat\[data-pos="bottom"\] \{ align-items: flex-end/);
  // free region: panel at the top -> top inset = panel bottom; at the bottom -> bottom inset; side panel on wide screens -> left/right
  assert.deepEqual(safeArea({ t: 72, l: 12, w: 351, h: 250 }, 375, 812, 64), { top: 322, bottom: 0, left: 0, right: 0 });
  assert.deepEqual(safeArea({ t: 560, l: 12, w: 351, h: 220 }, 375, 812, 64), { top: 64, bottom: 252, left: 0, right: 0 });
  assert.deepEqual(safeArea({ t: 200, l: 80, w: 540, h: 300 }, 1440, 900, 64), { top: 64, bottom: 0, left: 620, right: 0 });
  assert.deepEqual(safeArea({ t: 200, l: 820, w: 540, h: 300 }, 1440, 900, 64), { top: 64, bottom: 0, left: 0, right: 620 });
  assert.deepEqual(safeArea(null, 375, 812, 64), { top: 64, bottom: 0, left: 0, right: 0 });
});

// ---- copy diet: less text everywhere (owner request). Limits are asserted on the built HTML. privacy/terms are exempt.
const words = t => t.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').split(/\s+/).filter(Boolean).length;
const sentences = t => t.replace(/<[^>]+>/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(Boolean).length;
test('copy diet: card lines <= 12 words, section intros <= 18 words, FAQ <= 2 sentences, patch bullets short', () => {
  const page = n => read(join(DIST, n, 'index.html'));
  const home = read(join(DIST, 'index.html'));
  const over = [];
  const lim = (label, text, max) => { if (words(text) > max) over.push(`${label} (${words(text)} > ${max}): ${text.replace(/<[^>]+>/g, '').trim().slice(0, 70)}`); };
  // home: beat panels = title + one sentence; bento tiles = title + one line
  for (const m of home.matchAll(/<div class="panel[^"]*">([\s\S]*?)<\/div>/g)) {
    const ps = [...m[1].matchAll(/<p(?: class="(sub|cta-row)")?>([\s\S]*?)<\/p>/g)].filter(x => !x[1] || x[1] === 'sub');
    for (const p of ps) { lim('home panel line', p[2], 18); assert.ok(sentences(p[2]) <= 1 || p[1] === 'sub', 'one sentence per panel line'); }
  }
  for (const m of home.matchAll(/<li class="b-[^>]*>[\s\S]*?<p>([\s\S]*?)<\/p>/g)) lim('bento line', m[1], 12);
  // how to play: each tip = title + one short line; small tips one line
  const htp = page('how-to-play');
  for (const m of htp.matchAll(/<li class="tip">[\s\S]*?<p>([\s\S]*?)<\/p>\s*<\/li>/g)) lim('tip line', m[1], 12);
  for (const m of htp.matchAll(/<li><svg[^>]*>[\s\S]*?<\/svg><b>[^<]*<\/b><span>([\s\S]*?)<\/span>/g)) lim('good-to-know line', m[1], 12);
  // pets: one short line per card
  for (const m of page('pets').matchAll(/<article class="pet"[\s\S]*?<\/h3>\s*<p>([\s\S]*?)<\/p>/g)) lim('pet line', m[1], 12);
  // intros of every page (lede / page-head paragraphs)
  for (const n of ['pets', 'how-to-play', 'faq', 'patch-notes']) for (const m of page(n).matchAll(/<p class="(?:lede|note-small)">([\s\S]*?)<\/p>/g)) lim(n + ' intro', m[1], 18);
  // FAQ answers
  for (const m of page('faq').matchAll(/<details class="qa"[^>]*><summary>[\s\S]*?<\/summary><p>([\s\S]*?)<\/p>/g)) { lim('faq answer', m[1], 25); assert.ok(sentences(m[1]) <= 2, 'faq answer has at most 2 sentences'); }
  // patch notes: devNote 3 sentences max, bullets one line
  const pn = page('patch-notes');
  for (const m of pn.matchAll(/<p class="dev">([\s\S]*?)<\/p>/g)) assert.ok(sentences(m[1]) <= 3, 'devNote at most 3 sentences');
  for (const m of pn.matchAll(/<section class="grp">[\s\S]*?<\/section>/g)) for (const li of m[0].matchAll(/<li>([\s\S]*?)<\/li>/g)) lim('patch bullet', li[1], 14);
  assert.deepEqual(over, [], 'copy too long:\n' + over.join('\n'));
});
