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
