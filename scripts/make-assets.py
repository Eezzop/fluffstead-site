"""One-off asset pipeline: converts the game's art into small WebP files for the site.
Run from fluffstead-site/:  python scripts/make-assets.py
Reads ../idle-game/assets and ../docs/launch/media (the real game captures). Output: public/img/."""
import os, shutil, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAME = os.path.join(ROOT, '..', 'idle-game')
MEDIA = os.path.join(ROOT, '..', 'docs', 'launch', 'media', 'screenshots')
OUT = os.path.join(ROOT, 'public', 'img')

SPECIES = ['biscuit','waffles','clover','nibbles','pip','lily','mochi','cloudy','quack','truffle','ember','hoot','frost','splash','prickle','snooze','bandit','zephyr','aurora','inkling','plume','flora','stardust','celeste','solara']

def save(im, path, **kw):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, 'WEBP', method=6, **kw)

total = 0
for s in SPECIES:
    im = Image.open(os.path.join(GAME, 'assets', 'pets', s + '.png')).convert('RGBA')
    im = im.resize((256, 256), Image.LANCZOS)
    save(im, os.path.join(OUT, 'pets', s + '.webp'), quality=82)
    for i, name in enumerate(['_0_c', '_1', '_2', '_3']):
        im = Image.open(os.path.join(GAME, 'assets', 'stages', s + name + '.png')).convert('RGBA')
        im = im.resize((96, 96), Image.LANCZOS)
        save(im, os.path.join(OUT, 'stages', '%s-%d.webp' % (s, i)), quality=80)

shots = {'01_ranch_day.png': 'ranch-day', '02_egg_reveal.png': 'egg-reveal', '03_dress_up.png': 'dress-up',
         '04_market.png': 'market', '05_ranch_dusk.png': 'ranch-dusk', '06_mailbox.png': 'mailbox'}
for src, name in shots.items():
    im = Image.open(os.path.join(MEDIA, src)).convert('RGB')
    w = 960; h = round(im.height * w / im.width)
    save(im.resize((w, h), Image.LANCZOS), os.path.join(OUT, 'shots', name + '.webp'), quality=76)
for src, name in {'07_mobile_dress_up_1080x1920.jpg': 'mobile-dress-up', '08_mobile_dusk_1080x1920.jpg': 'mobile-dusk'}.items():
    im = Image.open(os.path.join(MEDIA, src)).convert('RGB')
    save(im.resize((540, 960), Image.LANCZOS), os.path.join(OUT, 'shots', name + '.webp'), quality=76)

for f in ['og-image.png', 'icon.svg', 'apple-touch-icon.png', 'icon-192.png']:
    shutil.copy(os.path.join(GAME, f), os.path.join(ROOT, 'public', f))

for d, _, fs in os.walk(OUT):
    total += sum(os.path.getsize(os.path.join(d, f)) for f in fs)
print('public/img total KB:', round(total / 1024))
