// Build tests: node --test tests/build.test.mjs   (zero dependencies)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { build, weights, PAGES, site, nav, pets, patchNotes, faq, importMapHash } from '../build.mjs';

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

test('data schemas: patch notes', () => {
  assert.ok(patchNotes.length >= 3);
  let prev = '9999';
  for (const e of patchNotes) {
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(e.date <= prev, 'newest first'); prev = e.date;
    assert.equal(typeof e.title, 'string'); assert.ok(e.title.length > 3);
    assert.ok(Array.isArray(e.tags) && e.tags.every(t => typeof t === 'string'));
    assert.ok(Array.isArray(e.items) && e.items.length >= 1 && e.items.every(i => typeof i === 'string' && i.length > 5));
  }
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
    assert.ok(p.text.includes(p.name), p.id + ' text names the pet');
    assert.ok(p.text.includes(PROD[p.product]), p.id + ' text mentions its product');
    assert.ok(p.text.toLowerCase().includes(p.favourite), p.id + ' text mentions its favourite taste');
    assert.equal(p.text.split(/(?<=\.)\s/).length, 2, p.id + ' has two sentences');
    for (const f of [`img/pets/${p.id}.webp`, ...[0, 1, 2, 3].map(i => `img/stages/${p.id}-${i}.webp`)]) assert.ok(existsSync(join(ROOT, 'public', f)), f);
  }
});

test('data schemas: faq, nav, site', () => {
  assert.ok(faq.length >= 8 && faq.length <= 10, 'faq has 8-10 items, has ' + faq.length);
  for (const f of faq) { assert.ok(f.q.endsWith('?')); assert.ok(f.a.length > 20); }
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

// colour contrast (WCAG AA 4.5:1) for the palette pairs actually used by text
const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
test('contrast: text pairs meet 4.5:1', () => {
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  const v = n => css.match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))[1];
  const pairs = [['ink', 'bg'], ['ink', 'card'], ['dim', 'bg'], ['dim', 'card'], ['dim', 'sand'], ['sage-d', 'bg'], ['sage-d', 'card'], ['sage-d', 'sage-l'], ['ink', 'peach'], ['ink', 'sage-l'], ['ink', 'peach-l'], ['ink', 'blue-l'], ['ink', 'sand'], ['focus', 'bg']];
  for (const [f, b] of pairs) assert.ok(ratio(v(f), v(b)) >= 4.5, `${f} on ${b}: ${ratio(v(f), v(b)).toFixed(2)}`);
  for (const m of css.matchAll(/\.rar-\w+ \{ background: (#[0-9a-f]{6})/g)) assert.ok(ratio(v('ink'), m[1]) >= 4.5, 'rarity chip ' + m[1]);
});

test('font: Playpen Sans is self-hosted, licensed, preloaded and allowed by the CSP', () => {
  const woff = join(ROOT, 'public', 'fonts', 'playpen-sans-latin.woff2');
  assert.ok(existsSync(woff) && statSync(woff).size < 200 * 1024, 'font file present and under 200 KB');
  assert.match(read(join(ROOT, 'public', 'fonts', 'OFL.txt')), /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.equal(readFileSync(woff).subarray(0, 4).toString('latin1'), 'wOF2');
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  assert.match(css, /@font-face\s*\{[^}]*"Playpen Sans"[^}]*font-weight:\s*100 800[^}]*font-display:\s*swap/);
  assert.match(css, /size-adjust:/, 'metric-matched fallback');
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(css), 'no third-party font host');
  for (const f of htmlFiles()) assert.match(read(f), /<link rel="preload" href="\/fonts\/playpen-sans-latin\.woff2" as="font" type="font\/woff2" crossorigin>/, relative(DIST, f));
  const cfg = JSON.parse(read(join(ROOT, 'vercel.json')));
  const csp = cfg.headers[0].headers.find(x => x.key === 'Content-Security-Policy').value;
  assert.match(csp, /font-src 'self'(;|$)/);
  assert.ok(existsSync(join(DIST, 'fonts', 'playpen-sans-latin.woff2')) && existsSync(join(DIST, 'fonts', 'OFL.txt')));
});

test('font weights: thin only for large display text, small text stays sturdy', () => {
  const css = read(join(ROOT, 'src', 'css', 'site.css'));
  const w = n => Number(css.match(new RegExp(`--w-${n}:\\s*(\\d+)`))[1]);
  assert.ok(w('display') >= 100 && w('display') <= 300, 'display weight');
  assert.ok(w('body') >= 400 && w('ui') >= 500 && w('head') >= 600, 'body/ui/head weights');
  // no numeric font-weight outside the @font-face ranges: every rule uses the variables
  const rules = css.replace(/@font-face\s*\{[^}]*\}/g, '');
  assert.deepEqual([...rules.matchAll(/font-weight:\s*(\d+)\b/g)].map(m => m[1]), [], 'use the --w-* variables, not numbers');
  // the thin variable is only applied to h1/h2 selectors
  for (const m of rules.matchAll(/([^{}]+)\{[^}]*font-weight:\s*var\(--w-display\)/g)) {
    for (const sel of m[1].split(',')) assert.match(sel.trim(), /(^|\s)h[12]$/, 'thin weight on ' + sel.trim());
  }
  // every h1/h2 that gets the thin weight is at least 28px at the smallest viewport (clamp minimum)
  for (const m of css.matchAll(/(^|\n)(h2|h1|\.page-head h1|\.legal h1)\s*\{[^}]*font-size:\s*(?:clamp\()?([\d.]+)rem/g)) assert.ok(parseFloat(m[3]) * 16 >= 28, `${m[2]} min size ${m[3]}rem`);
  // small text (.8-.95rem) must not use the thin or light weights
  for (const m of rules.matchAll(/([^{}]+)\{[^}]*font-size:\s*(?:\.[0-9]+rem)[^}]*font-weight:\s*var\(--w-(\w+)\)/g)) assert.ok(['ui', 'head', 'body'].includes(m[2]), m[1]);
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
