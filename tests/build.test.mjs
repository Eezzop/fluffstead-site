// Build tests: node --test tests/build.test.mjs   (zero dependencies)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { safeArea } from '../src/js/story.js';
import { judgeFrames, measureFrames, decideSpeed, describeSlow, median, pastScrollRatio, LIMIT_MS, HITCH_MS, SAMPLE_FRAMES, WARMUP_FRAMES, MIN_VALID } from '../src/js/guard.js'; // slow-device guard + footer lazy trigger
import { renderEntry, build, buildPage, buildCsp, analyticsState, GA_CSP, weights, PAGES, site, nav, pets, patchNotes, patchNext, faq, importMapHash } from '../build.mjs';
import { GA_MEASUREMENT_ID, GA_PLACEHOLDER, GA_ALLOWED_HOSTS, GAME_ANALYTICS_LIVE } from '../src/analytics.config.mjs';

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

test('llms.txt: llmstxt.org shape, absolute links to real pages, pets from data, no e-mail but support, no analytics words; robots.txt stays open', () => {
  const f = join(DIST, 'llms.txt');
  assert.ok(existsSync(f), 'dist/llms.txt');
  const txt = read(f);
  assert.ok(txt.startsWith('# '), 'starts with the H1');
  assert.equal((txt.match(/^# /gm) || []).length, 1, 'exactly one H1');
  assert.ok(txt.startsWith('# ' + site.name + '\n'));
  assert.match(txt, /^> .+/m, 'blockquote summary');
  assert.ok(txt.includes('> ' + site.description));
  assert.ok(txt.includes(site.aiSentence), 'AI-assisted sentence, verbatim from data/site.json');
  for (const h of ['Game', 'Pets', 'Help', 'Legal', 'Optional']) assert.ok(txt.includes(`\n## ${h}\n`), 'section ' + h);
  const urls = [...txt.matchAll(/\]\(([^)]*)\)/g)].map(m => m[1]);
  assert.ok(urls.length >= 8);
  for (const u of urls) {
    assert.ok(u.startsWith('https://www.fluffstead.com') || u.startsWith('https://play.fluffstead.com'), 'absolute fluffstead URL: ' + u);
    if (u.startsWith(site.url)) {
      const path = u.slice(site.url.length);
      assert.ok(path === '/sitemap.xml' ? existsSync(join(DIST, 'sitemap.xml')) : PAGES.some(p => p.path === path && !p.noindex && existsSync(p.out ? join(DIST, p.out) : join(DIST, p.path, 'index.html'))), 'built page: ' + u);
    }
  }
  assert.ok(urls.includes(site.playUrl) && urls.includes(site.url + '/pets/') && urls.includes(site.url + '/sitemap.xml'));
  for (const m of txt.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) assert.equal(m[0], 'support@fluffstead.com');
  assert.ok(txt.includes('support@fluffstead.com'));
  const petLine = txt.split('\n').find(l => l.startsWith('- [All '));
  assert.ok(petLine.includes(`All ${pets.length} species`), 'species count from data');
  const names = petLine.split('): ')[1].split(', ');
  assert.deepEqual(names, pets.map(p => p.name), 'every species, in data order');
  assert.ok(!/google|analytics|\bads?\b|advert/i.test(txt), 'no analytics or ad wording');
  assert.ok(!read(join(DIST, 'sitemap.xml')).includes('llms.txt'), 'llms.txt is not a page: not in the sitemap');
  const robots = read(join(DIST, 'robots.txt'));
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.ok(!/Disallow/i.test(robots), 'robots.txt stays open to every crawler');
  assert.match(robots, /^Sitemap: https:\/\/www\.fluffstead\.com\/sitemap\.xml$/m);
  const cfg = JSON.parse(read(join(ROOT, 'vercel.json')));
  const lh = cfg.headers.find(x => x.source === '/llms.txt');
  assert.ok(lh && lh.headers.some(x => x.key === 'Content-Type' && x.value === 'text/plain; charset=utf-8'), 'llms.txt served as UTF-8 plain text');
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
  for (const f of faq) for (const a of [f.a, f.aAnalytics, f.aGameLive].filter(Boolean)) { assert.ok(f.q.endsWith('?')); assert.ok(a.length > 20); assert.ok(a.split(/(?<=[.!?])\s+/).length <= 2 && a.split(/\s+/).length <= 25, 'FAQ answer is at most 2 short sentences: ' + f.q); }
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
    for (const u of urls) assert.ok(allowedHosts.includes(new URL(u).host) || (/[\\/]consent\.js$/.test(f) && u.startsWith('https://www.googletagmanager.com/gtag/js')), `${relative(DIST, f)} contains ${u}`);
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
  assert.ok(!/AI-assisted/.test(foot.slice(foot.indexOf('<footer'))), 'the footer no longer carries the AI sentence (owner decision); FAQ, terms and llms.txt keep the honest wording');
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

test('footer: closing scene (poster of the world, final CTA card, grouped links over it), no AI sentence in the footer, contact, no social', () => {
  for (const f of htmlFiles()) {
    const html = read(f), name = relative(DIST, f);
    const foot = html.match(/<footer class="site-footer" id="site-footer">([\s\S]*?)<\/footer>/)?.[1];
    assert.ok(foot, 'closing-scene footer in ' + name);
    // the world: the same scene as a poster still (portrait on phones), decorative, lazy; the home page shows the live world through it
    assert.match(foot, /^\s*<picture class="foot-poster" aria-hidden="true"><source media="\(max-width: 859px\)" srcset="\/world\/posters\/footer-portrait\.webp\?v=[0-9a-f]{10}"[^>]*><img src="\/world\/posters\/footer\.webp\?v=[0-9a-f]{10}" alt="" [^>]*loading="lazy"/, 'poster ' + name);
    for (const p of ['footer.webp', 'footer-portrait.webp']) assert.ok(existsSync(join(DIST, 'world', 'posters', p)), p);
    assert.ok(/<section class="final" aria-labelledby="h-final">\s*<h2 id="h-final">Come back inside\.<\/h2>/.test(foot), 'final card ' + name);
    assert.ok(/<a class="btn primary big" href="https:\/\/play\.fluffstead\.com">Play free in your browser<\/a>/.test(foot), 'final CTA ' + name);
    assert.ok(foot.indexOf('class="final"') < foot.indexOf('class="foot-links"'), 'CTA card first, links panel last');
    // links: three short groups in one footer nav, every page links the same places
    const fnav = foot.match(/<nav class="foot-nav" aria-label="Footer">([\s\S]*?)<\/nav>/)[1];
    assert.deepEqual([...fnav.matchAll(/<h2 class="foot-h">([^<]+)<\/h2>/g)].map(m => m[1]), ['Game', 'Legal', 'Contact'], 'footer groups ' + name);
    const links = [...fnav.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(m => [m[1], m[2]]);
    assert.deepEqual(links, [['https://play.fluffstead.com', 'Play free'], ['/pets/', 'Pets'], ['/how-to-play/', 'How to play'], ['/patch-notes/', 'Patch notes'], ['/faq/', 'FAQ'],
      ['/privacy/', 'Privacy'], ['/terms/', 'Terms'], ['mailto:support@fluffstead.com', 'support@fluffstead.com']], 'footer links ' + name);
    for (const [, label] of links.slice(0, -1)) assert.ok(label.split(' ').length <= 3, 'short footer label: ' + label);
    assert.match(foot, /<p class="foot-fine"><span>&copy; 20\d\d Fluffstead<\/span><\/p>/, 'fine print is the copyright line only ' + name);
    assert.ok(!/youtube|tiktok|instagram|discord|twitter|x\.com|facebook/i.test(foot), 'no social links until the site allows external hosts');
    assert.ok(!/analytics|google|measure/i.test(textOf(foot)), 'no analytics wording in the footer');
    assert.ok(!/id="runner"|runner-canvas/.test(html), 'the separate runner canvas is gone: the footer shows the stage itself');
  }
  // the "Cookie settings" slot sits in the Legal group (owned by consent.js, hidden until it reveals it) and exists only when analytics is on
  const legal = on => pageHtml(PAGES[0], on).match(/<div class="foot-col fc-legal">([\s\S]*?)<\/div>/)[1];
  assert.ok(legal(ON).endsWith('<li hidden><button class="linkbtn" type="button" data-cookie-settings>Cookie settings</button></li></ul>'));
  assert.ok(!legal(OFF).includes('Cookie settings'));
});

test('footer CSS: full-height scene, light title on the night scene, links on a readable panel, 44px links, focus kept, live world only via html.foot-live, banner room', () => {
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  const block = css.slice(css.indexOf('/* footer */'), css.indexOf('/* end footer */'));
  assert.ok(block.length > 500, 'delimited footer block exists');
  assert.match(block, /\.site-footer \{[^}]*min-height: 100svh/, 'closes the page: at least one screen tall');
  assert.match(block, /\.site-footer ul a, \.site-footer \.linkbtn \{[^}]*min-height: 44px; min-width: 44px/);
  assert.ok(!/outline:\s*(0|none)/.test(block), 'footer keeps the global :focus-visible ring');
  assert.ok(!/font-weight:\s*\d/.test(block), 'weights only via --w-* variables');
  assert.match(block, /html\.foot-live \.site-footer \{ background: transparent; \}/, 'transparent only when the live world drives the footer');
  assert.match(block, /body:has\(> \.consent\) \.site-footer \{[^}]*padding-bottom: (\d+)px/, 'room for the consent card');
  assert.ok(Number(block.match(/body:has\(> \.consent\) \.site-footer \{[^}]*padding-bottom: (\d+)px/)[1]) >= 200, 'phone: the consent card (~180px) never covers the links');
  assert.match(block, /@media \(prefers-reduced-motion: reduce\) \{ \.site-header \{ transition: none; \} \}/);
  assert.match(block, /html\.foot-in \.site-header:not\(:focus-within\)/, 'the header comes back as soon as it has focus');
  const v = n => css.match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))[1], hex = c => '#' + c.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
  // the title block sits directly on the night scene: no box, no haze, light text (checked on the real scene pixels in the smoke test)
  const fin = block.slice(block.indexOf('.final {'), block.indexOf('.foot-links {'));
  assert.ok(!/background|clip-path|backdrop-filter|::before/.test(fin), 'no box or haze behind the title block');
  assert.match(fin, /\.final \{[^}]*color: var\(--night-ink\)/);
  assert.ok(ratio(v('night-ink'), '#2f3a63') >= 4.5 && /\.site-footer \{[^}]*background: #2f3a63/.test(block), 'light title on the night zenith (also the colour shown before the still loads)');
  // the links sit on one translucent cream panel; worst case = a black scene behind it
  const m = block.match(/\.foot-links \{[^}]*linear-gradient\(135deg, rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\) 0 66%, rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/);
  assert.ok(m, 'links panel uses the translucent cream card gradient');
  for (const [r, g, b, a] of [m.slice(1, 5), m.slice(5, 9)].map(x => x.map(Number))) {
    assert.ok(a >= .94, 'panel alpha ' + a);
    for (const back of [[0, 0, 0], [43, 53, 99], [120, 140, 90]]) {
      const panel = hex([r, g, b].map((c, k) => c * a + back[k] * (1 - a)));
      for (const t of ['ink', 'dim', 'sage-d']) assert.ok(ratio(v(t), panel) >= 4.5, `${t} on the links panel over ${back}: ${ratio(v(t), panel).toFixed(2)}`);
      assert.ok(ratio(v('focus'), panel) >= 3, `focus ring on the links panel over ${back}`);
    }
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


// ------------------------------------------------------------------ analytics: one consent-gated GA4 loader, nothing else
const HOST = 'www.fluffstead.com';
const OFF = analyticsState(GA_PLACEHOLDER, false), ON = analyticsState('G-TEST123456', false), ON_GAME = analyticsState('G-TEST123456', true);
const layout = read(join(ROOT, 'src', 'templates', 'layout.html'));
const pageHtml = (pg, ga) => buildPage(pg, layout, ga);
const privacyPg = PAGES.find(p => p.path === '/privacy/');
const GOOGLE_HOSTS = /googletagmanager|google-analytics|analytics\.google|gtag|dataLayer|doubleclick|googlesyndication|adsbygoogle|pagead2/i;
const noAdsenseMeta = html => html.replace(/<meta name="google-adsense-account"[^>]*>/, '');

test('analytics config: one constant, placeholder or a real G- id; malformed ids fail the build', () => {
  assert.match(GA_MEASUREMENT_ID, /^G-[A-Z0-9]{6,12}$/);
  assert.equal(GA_PLACEHOLDER, 'G-XXXXXXXXXX');
  assert.equal(analyticsState(GA_PLACEHOLDER).enabled, false);
  assert.equal(analyticsState('G-TEST123456').enabled, true);
  assert.throws(() => analyticsState('UA-12345-1'));
  assert.throws(() => analyticsState('G-abc'));
  // the id is written in exactly one source file
  for (const f of walk(join(ROOT, 'src')).concat(join(ROOT, 'build.mjs'))) if (!/analytics\.config\.mjs$/.test(f) && /\.(m?js|html)$/.test(f)) assert.ok(!/G-[A-Z0-9]{8,}/.test(read(f).replace(/G-XXXXXXXXXX|G-TEST123456/g, '')), 'id literal in ' + f);
});

test('analytics: with a real ID configured, every built page carries the gated loader and the CSP carries the Google hosts', () => {
  const cur = analyticsState();
  assert.equal(cur.enabled, GA_MEASUREMENT_ID !== GA_PLACEHOLDER);
  if (!cur.enabled) return; // placeholder mode is covered by the next test
  for (const f of htmlFiles()) {
    const html = read(f);
    assert.equal((html.match(new RegExp(`<script defer src="/js/consent\\.js" data-ga-id="${GA_MEASUREMENT_ID}" data-ga-hosts="www\\.fluffstead\\.com"></script>`, 'g')) || []).length, 1, relative(DIST, f));
    assert.ok(html.includes('data-cookie-settings'), 'footer link in ' + relative(DIST, f));
    assert.ok(!/googletagmanager|gtag\(|dataLayer/i.test(noAdsenseMeta(html)), 'GA script not in the HTML of ' + relative(DIST, f));
  }
  assert.ok(existsSync(join(DIST, 'js', 'consent.js')));
  assert.ok(read(join(ROOT, 'vercel.json')).includes('https://www.googletagmanager.com'));
});

test('analytics placeholder mode (injected value) is a complete no-op: no loader, no hook, no Google host, strict CSP', () => {
  for (const pg of PAGES) {
    const html = pageHtml(pg, OFF);
    assert.ok(!GOOGLE_HOSTS.test(noAdsenseMeta(html)), 'no Google script or hook in ' + pg.path);
    assert.ok(!/consent\.js|data-ga-id|data-cookie-settings|Cookie settings|fs_consent/.test(html), 'no consent hook in ' + pg.path);
  }
  assert.ok(pageHtml(privacyPg, OFF).includes('no cookies, no analytics'));
  assert.ok(!/https?:/.test(buildCsp(OFF)), 'CSP names no external host while analytics is off');
});

test('analytics on: the GA script is NOT in any page HTML (only a same-origin loader), no inline script, footer link present', () => {
  for (const pg of PAGES) {
    const html = pageHtml(pg, ON);
    assert.equal((html.match(/<script defer src="\/js\/consent\.js" data-ga-id="G-TEST123456" data-ga-hosts="www\.fluffstead\.com"><\/script>/g) || []).length, 1, 'one loader in ' + pg.path);
    assert.ok(!/googletagmanager|google-analytics|gtag|dataLayer/i.test(html), 'GA script and commands are not in the HTML of ' + pg.path);
    const inline = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]).filter(a => !/\bsrc=/.test(a));
    for (const a of inline) assert.match(a, /type="(importmap|application\/ld\+json)"/, 'only data scripts are inline in ' + pg.path);
    assert.equal((html.match(/<li hidden><button class="linkbtn" type="button" data-cookie-settings>Cookie settings<\/button><\/li>/g) || []).length, 1, 'footer link in ' + pg.path);
  }
});

test('analytics CSP: exactly the listed Google hosts are added, everything else unchanged', () => {
  assert.deepEqual(GA_CSP, {
    script: ['https://www.googletagmanager.com'],
    connect: ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'],
    img: ['https://*.google-analytics.com', 'https://*.googletagmanager.com'],
  });
  const csp = buildCsp(ON), off = buildCsp(OFF);
  let stripped = csp;
  for (const hosts of Object.values(GA_CSP)) for (const h of hosts) stripped = stripped.replace(' ' + h, '');
  assert.equal(stripped, off, 'only Google hosts were added');
  assert.deepEqual([...new Set(csp.match(/https:\/\/[^\s;]+/g))].sort(), ['https://*.analytics.google.com', 'https://*.google-analytics.com', 'https://*.googletagmanager.com', 'https://www.googletagmanager.com']);
  assert.match(csp, /script-src 'self' 'sha256-[^']+' 'wasm-unsafe-eval' https:\/\/www\.googletagmanager\.com;/);
  assert.ok(!/unsafe-inline/.test(csp), 'no unsafe-inline');
  const cfg = JSON.parse(read(join(ROOT, 'vercel.json')));
  assert.equal(cfg.headers[0].headers.find(x => x.key === 'Content-Security-Policy').value, buildCsp(analyticsState()), 'vercel.json matches the current config');
});

test('analytics: only the single approved GA4 loader exists; ad SDKs and other trackers stay forbidden', () => {
  const files = walk(DIST).filter(f => /\.(html|css|js|xml|json)$/.test(f) && !/[\\/](vendor|world)[\\/]/.test(f));
  for (const f of files) {
    const t = read(f);
    assert.ok(!/adsbygoogle|googlesyndication|pagead2|doubleclick|data-ad-client|data-ad-slot/i.test(t), 'no ad SDK in ' + relative(DIST, f));
    assert.ok(!/hotjar|clarity\.ms|plausible|mixpanel|segment\.(io|com)|connect\.facebook|fbevents|matomo|piwik|fullstory|posthog|amplitude/i.test(t), 'no other analytics in ' + relative(DIST, f));
    if (!/[\\/]js[\\/]consent\.js$/.test(f)) assert.ok(!/googletagmanager|google-analytics|gtag\(|dataLayer/i.test(noAdsenseMeta(t)), 'GA only in consent.js: ' + relative(DIST, f));
  }
  assert.equal(existsSync(join(DIST, 'js', 'consent.js')), analyticsState().enabled, 'consent.js ships only when analytics is on');
  assert.deepEqual([...new Set(read(join(ROOT, 'src', 'js', 'consent.js')).match(/https?:\/\/[^\s'"`]+/g))], ['https://www.googletagmanager.com/gtag/js?id=']);
  for (const f of walk(join(ROOT, 'src', 'js')).filter(f => !/consent\.js$/.test(f))) assert.ok(!/googletagmanager|google-analytics|gtag\(|dataLayer/i.test(read(f)), f);
});

test('privacy text, game live: GA4 only if you accept, what it collects, purposes, no ads, retention, provider, footer link and game Privacy tab, site and game', () => {
  const pr = pageHtml(privacyPg, ON_GAME);
  for (const s of ['Google Analytics 4', 'only if you accept', 'approximate location', 'pseudonymous identifiers', 'not anonymous', 'audience measurement', 'which pages or features', 'improving them', 'cookies', 'No ads', 'we do not sell your data', '14 months', '13 months', 'Provider:</b> Google', 'Cookie settings', 'Settings board in the world and its Privacy tab', 'Share usage data', 'after your first hatch and 3 pets', 'about 2 minutes', 'stored on each device', 'play.fluffstead.com only', 'Copy save', 'This device', 'Analytics (website and game)', 'to the game at play.fluffstead.com', 'visit statistics for this website and the game', 'www.fluffstead.com', 'mailto:support@fluffstead.com', 'There is no advertising on this website']) assert.ok(pr.includes(s), s);
  assert.ok(!/no cookies, no analytics/.test(pr), 'the "no analytics" claim is gone when analytics is on');
  assert.ok(!/<a [^>]*href="https?:\/\/(?!www\.fluffstead\.com|play\.fluffstead\.com)/.test(pr));
  const text = textOf(pr);
  assert.ok(!/[\u2014\u2013]/.test(text) && !/\p{Extended_Pictographic}/u.test(text));
  assert.ok(!/anonymous (identifiers|usage|data)/i.test(pr), 'GA data is pseudonymous, never called anonymous');
});

test('privacy text, game NOT live: analytics covers the website only; no game Privacy tab, no signpost', () => {
  const pr = pageHtml(privacyPg, ON);
  for (const s of ['Google Analytics 4', 'only if you accept', 'Analytics (website)', 'count visits to this website.', 'the website is used', 'Cookie settings', 'audience measurement', 'pseudonymous identifiers', '14 months', 'visit statistics for this website.', 'and the game does not track you', 'export button in the mailbox settings']) assert.ok(pr.includes(s), s);
  for (const s of ['Privacy tab', 'Settings board', 'Share usage data', 'Copy save', 'signpost', 'Account tab', 'Analytics (website and game)', 'to the game at play.fluffstead.com', 'the website and the game are used', 'the settings panel']) assert.ok(!pr.includes(s), 'must not claim: ' + s);
});

test('privacy text: "Delete your account" follows GAME_ANALYTICS_LIVE (game signpost Account tab when live, e-mail only otherwise)', () => {
  assert.equal(typeof GAME_ANALYTICS_LIVE, 'boolean');
  const section = pr => pr.match(/<h2 id="delete-account">Delete your account<\/h2>([\s\S]*?)<h2>/)[1];
  for (const ga of [OFF, ON]) {
    const pr = pageHtml(privacyPg, ga), sec = section(pr);
    assert.ok(sec.includes('To delete your account and cloud save, e-mail support@fluffstead.com from the address you signed in with.'.replace('To delete', 'to delete')), 'e-mail sentence');
    for (const s of ['sign-in identity', 'cloud save', 'progress on your device stays on your device']) assert.ok(sec.includes(s), s);
    for (const s of ['signpost', 'Settings board', 'Account tab', 'settings panel']) assert.ok(!pr.includes(s), 'no in-game claim while the game is not live: ' + s);
    assert.ok(pr.includes('Delete my account and data') && pr.includes('open the mailbox, then "Save my ranch"'));
  }
  for (const ga of [analyticsState(GA_PLACEHOLDER, true), ON_GAME]) {
    const pr = pageHtml(privacyPg, ga), sec = section(pr);
    for (const s of ['Settings board', 'Account tab', 'Delete my account', 'press and hold', 'signed in and online', 'e-mail', 'cloud save', 'Also delete my ranch on this device', 'progress on your device stays on your device']) assert.ok(sec.includes(s), s);
    assert.ok(!/signpost|mailbox/.test(pr), 'no signpost or mailbox wording in the game-live variant');
    assert.ok(sec.split(/\s+/).length <= 110, 'short section');
    assert.ok(!pr.includes('open the mailbox, then "Save my ranch"'), 'old delete path removed');
  }
});

test('privacy and FAQ in the built dist match the current config', () => {
  const live = read(join(DIST, 'privacy', 'index.html')), cur = analyticsState();
  assert.equal(/Google Analytics 4/.test(live), cur.enabled);
  assert.equal(/Privacy tab/.test(live), cur.enabled && cur.gameLive);
  assert.equal(/Settings board/.test(live), cur.gameLive);
  const faqPage = pageHtml(PAGES.find(p => p.path === '/faq/'), ON);
  assert.ok(faqPage.includes('Only if you accept: then Google Analytics counts visits.') && !faqPage.includes('no analytics, nothing loaded') && !/game/i.test(faq.find(f => f.aAnalytics).aAnalytics), 'FAQ analytics answer is about the website only');
});

test('FAQ backup answer follows GAME_ANALYTICS_LIVE: Settings board when live, old mailbox wording until then', () => {
  const faqPg = PAGES.find(p => p.path === '/faq/');
  const liveHtml = pageHtml(faqPg, ON_GAME), interim = pageHtml(faqPg, ON);
  assert.ok(liveHtml.includes('Copy save, in the Settings board under Account, makes a backup.') && !liveHtml.includes('mailbox settings'));
  assert.ok(interim.includes('The mailbox settings have an export button for a backup.') && !interim.includes('Settings board'));
});

test('hostname guard: only the production host measures; localhost, 127.0.0.1 and *.vercel.app previews do nothing', () => {
  assert.deepEqual(GA_ALLOWED_HOSTS, [new URL(site.url).hostname]);
  for (const h of ['localhost', '127.0.0.1', '[::1]', 'fluffstead-site.vercel.app', 'fluffstead-site-git-x-team.vercel.app', 'fluffstead.com', 'play.fluffstead.com', 'evil.example']) {
    for (const stored of [null, 'accepted']) {
      const b = fakeBrowser({ hostname: h, stored });
      assert.equal(b.env.placed.length, 0, 'no banner on ' + h);
      assert.equal(b.env.head.length, 0, 'no script on ' + h);
      assert.equal(b.ctx.dataLayer, undefined, 'no dataLayer on ' + h);
      assert.equal(b.settings.parentElement.hidden, true, 'footer button stays hidden on ' + h);
      assert.deepEqual(b.env.cookieWrites, []);
    }
  }
  const prod = fakeBrowser({ hostname: 'www.fluffstead.com' });
  assert.equal(prod.env.placed.length, 1); assert.equal(prod.settings.parentElement.hidden, false, 'footer button shows on the production host');
  assert.equal(fakeBrowser({ hostname: '127.0.0.1', hosts: '127.0.0.1' }).env.placed.length, 1, 'the allowed list is injectable (preview builds)');
  assert.equal(fakeBrowser({ hosts: '' }).env.placed.length, 0, 'no host list means no-op');
  assert.match(read(join(ROOT, 'src', 'js', 'consent.js')), /HOSTS\.includes\(location\.hostname\)/);
});

// consent.js runs here against a tiny fake browser: nothing loads and nothing is stored before Accept
function fakeBrowser({ id = 'G-TEST123456', stored = null, cookie = '', storageThrows = false, hostname = 'www.fluffstead.com', hosts = 'www.fluffstead.com', cssPosition = 'fixed' } = {}) {
  const el = tag => ({ tag, children: [], attrs: {}, className: '', style: {}, listeners: {}, removed: false, append(...n) { this.children.push(...n); }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.listeners[t] = f; }, remove() { this.removed = true; }, focus() { env.focused = this; }, after(n) { env.placed.push(n); }, click() { this.listeners.click && this.listeners.click(); }, get firstChild() { return this.children[0]; } });
  const store = new Map(stored ? [['fs_consent', stored]] : []);
  const env = { placed: [], head: [], cookieWrites: [], focused: null, jar: cookie, store };
  const settings = el('button');
  settings.parentElement = { hidden: true };
  const ctx = {
    document: {
      querySelector: sel => (sel === 'script[data-ga-id]' ? (id ? { dataset: { gaId: id, gaHosts: hosts } } : null) : sel === '.skip' ? el('a') : null),
      querySelectorAll: sel => (sel === '[data-cookie-settings]' ? [settings] : []),
      createElement: el, head: { append: n => env.head.push(n) }, body: { append: n => env.placed.push(n) },
      get cookie() { return env.jar; },
      set cookie(v) { env.cookieWrites.push(v); if (/expires=Thu, 01 Jan 1970/.test(v)) { const n = v.split('=')[0]; env.jar = env.jar.split(';').map(c => c.trim()).filter(c => c.split('=')[0] !== n).join('; '); } },
    },
    location: { hostname }, matchMedia: () => ({ matches: false }), encodeURIComponent, getComputedStyle: () => ({ position: cssPosition }),
    localStorage: { getItem: k => { if (storageThrows) throw new Error('denied'); return store.get(k) ?? null; }, setItem: (k, v) => { if (storageThrows) throw new Error('denied'); store.set(k, v); } },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read(join(ROOT, 'src', 'js', 'consent.js')), ctx);
  const banner = () => env.placed[env.placed.length - 1];
  const buttons = () => banner().children[2].children;
  const layer = () => (ctx.dataLayer || []).map(a => JSON.parse(JSON.stringify(Array.from(a))));
  return { ctx, env, settings, banner, buttons, layer };
}
// textContent is set on the fake elements by consent.js, so read it from there
const label = b => b.textContent;

test('consent.js: before any choice nothing from Google loads, nothing is stored, no cookie is set; banner has two equal buttons', () => {
  const b = fakeBrowser();
  assert.equal(b.env.head.length, 0, 'no script appended');
  assert.equal(b.ctx.dataLayer, undefined, 'no dataLayer');
  assert.equal(b.env.store.size, 0, 'nothing stored before a choice');
  assert.deepEqual(b.env.cookieWrites, []);
  const banner = b.banner();
  assert.equal(banner.attrs.role, 'region');
  assert.match(banner.className, /consent/);
  const [title, body, , more] = banner.children;
  assert.deepEqual([title.textContent, body.textContent, more.textContent], ['Help us improve Fluffstead', 'We measure our audience and how Fluffstead is used, to understand what works and improve it.', 'Learn more']);
  assert.equal(more.href, '/privacy/', 'small link to /privacy/ comes last: title > body > buttons > link');
  assert.equal(banner.attrs['aria-labelledby'], title.id);
  assert.deepEqual(b.buttons().map(label), ['Decline', 'Accept']);
  assert.equal(new Set(b.buttons().map(x => x.className)).size, 1, 'both buttons share the same style (equal weight)');
  assert.ok(b.buttons().every(x => x.type === 'button'));
});

test('consent banner text names no provider or tool (those stay on /privacy/)', () => {
  const b = fakeBrowser();
  const text = [b.banner().children[0].textContent, b.banner().children[1].textContent, ...b.buttons().map(label), b.banner().children[3].textContent, b.banner().attrs['aria-labelledby']].join(' ');
  assert.ok(!/google|analytics|gtag|hotjar|clarity|plausible|matomo|facebook|cookie|_ga|tag manager/i.test(text), 'banner text: ' + text);
  const src = read(join(ROOT, 'src', 'js', 'consent.js'));
  for (const m of src.matchAll(/(?:textContent|append)\(?\s*=?\s*'([^']+)'/g)) assert.ok(!/google|analytics|hotjar|cookie/i.test(m[1]), 'literal shown to visitors: ' + m[1]);
  assert.ok(b.banner().children[0].textContent.length <= 40 && b.banner().children[1].textContent.length <= 100, 'copy diet');
});

test('consent.js: Accept loads gtag with Consent Mode v2 defaults (ads denied, analytics granted), no signals, no ad personalisation', () => {
  const b = fakeBrowser();
  const banner = b.banner();
  b.buttons()[1].click();
  assert.equal(b.env.store.get('fs_consent'), 'accepted');
  assert.equal(b.env.head.length, 1);
  assert.equal(b.env.head[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-TEST123456');
  const L = b.layer();
  assert.deepEqual(L[0], ['consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' }]);
  assert.deepEqual(L[1], ['consent', 'update', { analytics_storage: 'granted' }]);
  assert.equal(L[2][0], 'js');
  assert.deepEqual(L[3].slice(0, 2), ['config', 'G-TEST123456']);
  assert.equal(L[3][2].allow_google_signals, false);
  assert.equal(L[3][2].allow_ad_personalization_signals, false);
  assert.equal(L[3][2].cookie_domain, 'www.fluffstead.com');
  assert.ok(!/(ad_storage|ad_user_data|ad_personalization)":"granted/.test(JSON.stringify(L)), 'ads are never granted');
  assert.equal(banner.removed, true, 'banner closes');
});

test('consent.js: Decline loads nothing; later visits stay silent; an accepted choice loads without asking', () => {
  const d = fakeBrowser();
  d.buttons()[0].click();
  assert.equal(d.env.store.get('fs_consent'), 'declined');
  assert.equal(d.env.head.length, 0); assert.equal(d.ctx.dataLayer, undefined);
  const again = fakeBrowser({ stored: 'declined' });
  assert.equal(again.env.placed.length, 0, 'no banner after a decision'); assert.equal(again.env.head.length, 0);
  const acc = fakeBrowser({ stored: 'accepted' });
  assert.equal(acc.env.placed.length, 0, 'no banner after Accept'); assert.equal(acc.env.head.length, 1);
  const junk = fakeBrowser({ stored: 'maybe' });
  assert.equal(junk.env.placed.length, 1, 'an unknown stored value counts as no choice'); assert.equal(junk.env.head.length, 0);
});

test('consent.js: footer "Cookie settings" reopens the choice; declining after accepting stops tracking and removes the _ga cookies', () => {
  const b = fakeBrowser({ stored: 'accepted', cookie: '_ga=GA1.1.1; _ga_ABC123=GS1.1; theme=sand' });
  assert.equal(b.env.placed.length, 0);
  b.settings.click();
  assert.equal(b.env.placed.length, 1);
  assert.equal(label(b.env.focused), 'Decline', 'focus moves to the banner when it is opened on purpose');
  b.settings.click();
  assert.equal(b.env.placed.length, 1, 'no second banner');
  b.buttons()[0].click();
  assert.equal(b.env.store.get('fs_consent'), 'declined');
  assert.equal(b.ctx['ga-disable-G-TEST123456'], true);
  assert.deepEqual(b.layer().pop(), ['consent', 'update', { analytics_storage: 'denied' }]);
  assert.equal(b.env.jar, 'theme=sand', 'only the analytics cookies are removed');
  assert.equal(b.env.focused, b.settings, 'focus returns to the footer button');
});

test('consent.js: the banner never renders in the page flow, even with a stale stylesheet that lacks the .consent rules', () => {
  const ok = fakeBrowser();
  assert.deepEqual(ok.banner().style, {}, 'styled by site.css: no inline style');
  for (const cssPosition of ['static', '']) {
    const st = fakeBrowser({ cssPosition }).banner().style;
    assert.equal(st.position, 'fixed', 'floats at the bottom');
    assert.ok(st.bottom && st.left && st.right && Number(st.zIndex) > 40, 'pinned to the bottom edge, above the header');
  }
});

test('vercel.json caching: HTML, CSS, JS, JSON and models revalidate on every load; only pictures and the font are cached long; changed posters are versioned', () => {
  const cfg = JSON.parse(read(join(ROOT, 'vercel.json')));
  const cc = cfg.headers.flatMap(h => h.headers.filter(x => x.key === 'Cache-Control').map(x => [h.source, x.value]));
  const re = src => new RegExp('^' + src.replace(/\(\.\*\)/g, '.*') + '$');
  const policy = path => cc.filter(([src]) => re(src).test(path)).map(([, v]) => v);
  for (const p of ['/', '/faq/', '/css/site.css', '/js/consent.js', '/js/main.js', '/world/world.js', '/world/src/models.js', '/vendor/three/three.bundle.min.js', '/world/assets/mochi.glb', '/world/assets/manifest.json', '/sitemap.xml', '/robots.txt'])
    assert.deepEqual(policy(p), ['public, max-age=0, must-revalidate'], 'revalidate ' + p);
  for (const p of ['/img/pets/mochi.webp', '/fonts/playpen-sans-latin.woff2', '/world/posters/footer.webp']) {
    const v = policy(p); assert.equal(v.length, 1, 'one rule for ' + p); assert.match(v[0], /max-age=86400/);
  }
  for (const f of htmlFiles()) for (const m of read(f).matchAll(/\/world\/posters\/footer(-portrait)?\.webp(\?v=[0-9a-f]{10})?/g)) assert.ok(m[2], 'footer poster URL is versioned in ' + relative(DIST, f));
});

test('consent.js: robust when localStorage is blocked or the id is missing', () => {
  const b = fakeBrowser({ storageThrows: true });
  assert.equal(b.env.placed.length, 1);
  b.buttons()[0].click();
  assert.equal(b.env.head.length, 0);
  const none = fakeBrowser({ id: '' });
  assert.equal(none.env.placed.length, 0); assert.equal(none.env.head.length, 0); assert.equal(none.ctx.dataLayer, undefined);
});

test('consent banner CSS: touch targets >= 44px, reduced motion respected, above the world and below the skip link, readable colours', () => {
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  assert.match(css, /\.consent \.btn \{[^}]*min-height: 48px/);
  assert.match(css, /\.consent-more \{[^}]*min-height: 44px/);
  assert.match(css, /\.consent-title \{[^}]*font-size: 1\.05rem/);
  assert.ok(!/\.consent \.btn\.primary|\.consent \.btn:(first|last|nth)/.test(css), 'Accept and Decline share one style');
  assert.match(css, /\.site-footer ul a, \.site-footer \.linkbtn \{[^}]*min-height: 44px/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{ \.consent\.fade/);
  assert.match(css, /\.consent \{[^}]*position: fixed/);
  const z = Number(css.match(/\.consent \{[^}]*z-index: (\d+)/)[1]);
  assert.ok(z > 40 && z < 100, 'above header (40), below skip link (100)');
  assert.ok(ratio('#4b4039', '#fffaf2') >= 4.5 && ratio('#3f6b4a', '#fffaf2') >= 4.5);
  assert.match(read(join(ROOT, 'src', 'js', 'consent.js')), /prefers-reduced-motion: reduce/);
});

// ---- slow-device guard (src/js/guard.js): median of valid frames, hitches dropped, visible tabs only, measured twice before giving up
const rep = (v, n) => Array(n).fill(v);
// A scripted browser: rAF callbacks run at the scripted frame times while the tab is visible (a hidden tab runs none), like Chrome.
function scriptedTab(frameMs, { hidden = false } = {}) {
  let t = 1000, vis = !hidden, q = [], listeners = [], slept = [], i = 0;
  const env = {
    now: () => t, raf: cb => { q.push(cb); return q.length; }, caf: () => { q = []; }, visible: () => vis,
    onVisibility: cb => { listeners.push(cb); return () => { listeners = listeners.filter(l => l !== cb); }; },
    sleep: async ms => { slept.push(ms); },
  };
  const tick = () => { const cbs = q; q = []; if (!vis) return false; t += typeof frameMs === 'number' ? frameMs : typeof frameMs === 'function' ? frameMs(i++) : frameMs[Math.min(i++, frameMs.length - 1)]; cbs.forEach(cb => cb(t)); return true; };
  const run = async (n = 400) => { for (let k = 0; k < n; k++) { tick(); await Promise.resolve(); } };
  const setVisible = v => { vis = v; listeners.slice().forEach(l => l(v)); };
  return { env, run, setVisible, slept, tick };
}

test('guard: judgeFrames: all fast = fast, statistic is the median', () => {
  const r = judgeFrames(rep(16.7, 40));
  assert.equal(r.verdict, 'fast'); assert.ok(Math.abs(r.median - 16.7) < 1e-9 && r.valid === 40 && r.hitches === 0);
  assert.equal(LIMIT_MS, 45); assert.equal(HITCH_MS, 250);
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 3, 2]), 2.5); assert.ok(Number.isNaN(median([])));
});

test('guard: one long hitch does not switch the world off (the plain average would: 39 x 16 ms + one 2 s frame = 66 ms)', () => {
  const d = [...rep(16, 39), 2000];
  assert.ok(d.reduce((a, b) => a + b) / d.length > LIMIT_MS, 'the old statistic fails this sample');
  const r = judgeFrames(d);
  assert.equal(r.verdict, 'fast'); assert.equal(r.hitches, 1); assert.equal(r.valid, 39); assert.equal(r.median, 16);
});

test('guard: a tab that was throttled or just resumed (a few 1 s frames, then normal) is fast', () => {
  const r = judgeFrames([...rep(1000, 6), ...rep(16.7, 34)]);
  assert.equal(r.verdict, 'fast'); assert.equal(r.hitches, 6); assert.ok(r.valid >= MIN_VALID);
});

test('guard: a truly slow device is slow, whether every frame is 80 ms or 900 ms (those are not "hitches": they are most of the sample)', () => {
  assert.equal(judgeFrames(rep(80, 40)).verdict, 'slow');
  assert.equal(judgeFrames(rep(221, 40)).verdict, 'slow');
  const r = judgeFrames(rep(873, 40));
  assert.equal(r.verdict, 'slow'); assert.equal(r.median, 873); assert.equal(r.hitches, 40);
  assert.equal(judgeFrames([...rep(70, 25), ...rep(20, 15)]).verdict, 'slow', 'median 70: slow');
  assert.equal(judgeFrames([...rep(12, 25), ...rep(120, 15)]).verdict, 'fast', 'a minority of long frames under the hitch limit: median 12 is still fast');
});

test('guard: the 45 ms limit applies to the median (strictly above = slow); too few frames = unknown, never a penalty', () => {
  assert.equal(judgeFrames(rep(45, 40)).verdict, 'fast');
  assert.equal(judgeFrames(rep(45.5, 40)).verdict, 'slow');
  assert.equal(judgeFrames(rep(200, 5)).verdict, 'unknown');
  assert.equal(judgeFrames([]).verdict, 'unknown');
  assert.ok(SAMPLE_FRAMES - Math.floor(SAMPLE_FRAMES * 0.2) >= MIN_VALID, 'a full sample keeps >= 30 valid frames even with the allowed share of hitches');
});

test('guard: measureFrames returns the frames after the warm-up and never counts a hidden tab', async () => {
  const b = scriptedTab([...rep(300, WARMUP_FRAMES), ...rep(16, 100)]);
  const p = measureFrames(b.env); await b.run();
  const d = await p;
  assert.equal(d.length, SAMPLE_FRAMES); assert.ok(d.every(x => x === 16), 'warm-up hitches are not part of the sample');
  // opened in a background tab: nothing runs until it is shown; the sample starts then
  const h = scriptedTab(rep(16, 100), { hidden: true });
  let done = false; const q = measureFrames(h.env).then(x => { done = true; return x; });
  await h.run(50); assert.equal(done, false, 'no frames, no verdict while hidden');
  h.setVisible(true); await h.run();
  const e = await q; assert.equal(e.length, SAMPLE_FRAMES); assert.ok(e.every(x => x === 16));
  // hidden half way: the partial sample is thrown away, the sample restarts when visible again (the 20 s tab-switch gap is not measured)
  const m = scriptedTab(rep(16, 200));
  let got = null; measureFrames(m.env).then(x => { got = x; });
  for (let k = 0; k < 20; k++) { m.tick(); await Promise.resolve(); }
  m.setVisible(false); for (let k = 0; k < 20; k++) { m.tick(); await Promise.resolve(); }
  assert.equal(got, null);
  m.setVisible(true); await m.run();
  assert.equal(got.length, SAMPLE_FRAMES); assert.ok(got.every(x => x === 16));
});

test('guard: decideSpeed: fast = live; slow once then fast on the 3 s retry = live; slow twice = off with the statistic in the message', async () => {
  const fast = scriptedTab(16); const p1 = decideSpeed(fast.env); await fast.run(); const r1 = await p1;
  assert.equal(r1.slow, false); assert.equal(r1.attempts.length, 1); assert.deepEqual(fast.slept, []);

  // slow burst (page busy loading), then healthy: the second measurement saves the world
  const busy = scriptedTab(i => (i < WARMUP_FRAMES + SAMPLE_FRAMES ? 90 : 16)); const p2 = decideSpeed(busy.env); await busy.run(); const r2 = await p2;
  assert.equal(r2.slow, false); assert.equal(r2.attempts.length, 2); assert.equal(r2.attempts[0].verdict, 'slow'); assert.deepEqual(busy.slept, [3000]);

  const slow = scriptedTab(90); const p3 = decideSpeed(slow.env); await slow.run(); const r3 = await p3;
  assert.equal(r3.slow, true); assert.equal(r3.attempts.length, 2); assert.deepEqual(slow.slept, [3000]);
  const msg = describeSlow(r3);
  assert.match(msg, /^slow device \(median 90 ms per frame, limit 45 ms; 40 valid frames of 40, 0 hitches, 2 measurements\)$/);
});

test('guard: hidden then visible: a tab opened in the background is measured only once shown, and a healthy machine keeps its world', async () => {
  const b = scriptedTab(16, { hidden: true });
  let res = null; decideSpeed(b.env).then(x => { res = x; });
  await b.run(100); assert.equal(res, null); assert.deepEqual(b.slept, []);
  b.setVisible(true); await b.run();
  assert.equal(res.slow, false); assert.equal(res.result.median, 16);
});

test('footer lazy trigger: nothing before half of the scrollable distance, then yes (page 10000 px, window 800 px: 4600 px)', () => {
  const at = y => pastScrollRatio(y, 10000, 800);
  assert.equal(at(0), false); assert.equal(at(2000), false); assert.equal(at(4599), false);
  assert.equal(at(4600), true); assert.equal(at(9200), true);
  assert.equal(pastScrollRatio(0, 700, 800), true, 'a page that does not scroll shows its footer at once');
  assert.equal(pastScrollRatio(2300, 10000, 800, 0.25), true); assert.equal(pastScrollRatio(2299, 10000, 800, 0.25), false);
});

test('main.js: guard and lazy footer are wired (no plain average benchmark, footer scene only through loadFooter)', () => {
  const m = read(join(ROOT, 'src', 'js', 'main.js'));
  assert.ok(!/function benchmark\(/.test(m) && /decideSpeed\(/.test(m) && /describeSlow\(/.test(m), 'median guard in use');
  assert.match(m, /typeof world\.loadFooter !== 'function'\) return null;/, 'a world without loadFooter keeps the poster still');
  assert.match(m, /world\.loadFooter\(\)\.then\(ok => \{ if \(ok\) enable\(\); \}/, 'live footer only after the crew loaded');
  assert.equal((m.match(/classList\.add\('foot-live'\)/g) || []).length, 1, 'foot-live is set in exactly one place (enable)');
});
