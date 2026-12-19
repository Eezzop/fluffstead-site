// Shared by every page: marks the page as scripted and wires the mobile menu button.
const html = document.documentElement;
html.classList.add('js');

const btn = document.querySelector('.menu-btn');
const list = document.getElementById('site-menu');
if (btn && list) {
  const set = open => {
    list.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => set(btn.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && list.classList.contains('open')) { set(false); btn.focus(); } });
  document.addEventListener('click', e => { if (!e.target.closest('.site-nav')) set(false); });
}

// Closing scene: while the footer fills at least half of the screen the header steps aside (CSS .foot-in; it stays while it has focus).
// Only after the visitor has scrolled, so a short page never opens without its header.
const foot = document.getElementById('site-footer');
if (foot && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver(([e]) => {
    html.classList.toggle('foot-in', e.isIntersecting && scrollY > 40 && e.intersectionRect.height >= innerHeight * 0.5);
  }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  io.observe(foot);
}
