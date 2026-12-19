// Consent-gated Google Analytics 4: the only analytics on the site.
// Until the visitor presses Accept, nothing from Google is loaded and no cookie is set. The choice is kept in localStorage (fs_consent).
// Shipped (and referenced from the pages) only when a real measurement ID is set in src/analytics.config.mjs.
const KEY = 'fs_consent';
const tag = document.querySelector('script[data-ga-id]');
const ID = tag && tag.dataset.gaId;
// Only the production host may measure: localhost, 127.0.0.1 and *.vercel.app previews do nothing (no banner, no script, no footer button).
const HOSTS = ((tag && tag.dataset.gaHosts) || '').split(',').filter(Boolean);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let memory = null;
let loaded = false;
let banner = null;

const getChoice = () => {
  try { const v = localStorage.getItem(KEY); return v === 'accepted' || v === 'declined' ? v : null; } catch { return memory; }
};
const setChoice = v => { memory = v; try { localStorage.setItem(KEY, v); } catch { /* private mode: asked again next visit */ } };

function gtag() { window.dataLayer.push(arguments); }

// Consent Mode v2: ads are always denied (the site runs no ads); analytics is granted only after Accept.
function loadAnalytics() {
  if (loaded) return;
  loaded = true;
  window['ga-disable-' + ID] = false;
  window.dataLayer = window.dataLayer || [];
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' });
  gtag('consent', 'update', { analytics_storage: 'granted' });
  gtag('js', new Date());
  gtag('config', ID, {
    allow_google_signals: false, allow_ad_personalization_signals: false,
    cookie_domain: location.hostname, cookie_expires: 34128000, // this host only, 13 months
  });
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ID);
  document.head.append(s);
}

function clearAnalyticsCookies() {
  const names = document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => n === '_ga' || n.startsWith('_ga_'));
  const parts = location.hostname.split('.');
  const domains = [''];
  for (let i = 0; i < parts.length - 1; i++) { const d = parts.slice(i).join('.'); domains.push(d, '.' + d); }
  for (const n of names) for (const d of domains) document.cookie = n + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' + (d ? '; domain=' + d : '');
}

function stopAnalytics() {
  window['ga-disable-' + ID] = true;
  if (loaded) gtag('consent', 'update', { analytics_storage: 'denied' });
  clearAnalyticsCookies();
}

function closeBanner(returnFocus) {
  if (!banner) return;
  banner.remove();
  banner = null;
  if (returnFocus) returnFocus.focus();
}

function choose(value, returnFocus) {
  setChoice(value);
  if (value === 'accepted') loadAnalytics(); else stopAnalytics();
  closeBanner(returnFocus);
}

function showBanner(opener) {
  if (banner) return;
  banner = document.createElement('div');
  banner.className = 'consent' + (reduced ? '' : ' fade');
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-labelledby', 'consent-title');
  // hierarchy: title > one-line body > buttons > small link. No provider or tool is named here; that stays on /privacy/.
  const title = document.createElement('p');
  title.className = 'consent-title';
  title.id = 'consent-title';
  title.textContent = 'Help us improve Fluffstead';
  const p = document.createElement('p');
  p.className = 'consent-body';
  p.textContent = 'We measure our audience and how Fluffstead is used, to understand what works and improve it.';
  const a = document.createElement('a');
  a.className = 'consent-more';
  a.href = '/privacy/';
  a.textContent = 'Learn more';
  const row = document.createElement('div');
  row.className = 'consent-btns';
  for (const [label, value] of [['Decline', 'declined'], ['Accept', 'accepted']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.textContent = label;
    b.addEventListener('click', () => choose(value, opener));
    row.append(b);
  }
  banner.append(title, p, row, a);
  const skip = document.querySelector('.skip');
  if (skip && skip.after) skip.after(banner); else document.body.append(banner); // early in the tab order, drawn fixed at the bottom
  float(banner);
  if (opener) row.firstChild.focus();
}

// The stylesheet and this script are separate files. If a stale stylesheet without the .consent rules is ever served with this script,
// the banner must still float at the bottom: never in the page flow above the header, never shifting the page. Inline styles set through
// the CSSOM are allowed by the CSP (no style attribute in the HTML).
function float(el) {
  let pos = '';
  try { pos = getComputedStyle(el).position; } catch { pos = ''; }
  if (pos === 'fixed' || !el.style) return;
  Object.assign(el.style, { position: 'fixed', zIndex: '60', left: '12px', right: '12px', bottom: '12px', maxWidth: '440px', margin: '0 auto',
    padding: '14px 16px', background: '#fffaf2', color: '#4b4039', borderRadius: '14px', boxShadow: '0 8px 18px rgba(75, 64, 57, .28)' });
}

if (ID && HOSTS.includes(location.hostname)) {
  const choice = getChoice();
  if (choice === 'accepted') loadAnalytics();
  else if (choice === null) showBanner(null);
  for (const el of document.querySelectorAll('[data-cookie-settings]')) {
    if (el.parentElement) el.parentElement.hidden = false;
    el.addEventListener('click', () => showBanner(el));
  }
}
