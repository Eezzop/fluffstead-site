// One-off generator for data/pets.json. The facts (name, rarity, product, favourite taste, animal kind)
// come from idle-game/index.html (PETS list) and idle-game/data/products.json. Edit data/pets.json by hand afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
const PETS = [
  ['biscuit','cat','Biscuit','common'],['waffles','dog','Waffles','common'],['clover','rabbit','Clover','common'],
  ['nibbles','hamster','Nibbles','common'],['pip','chick','Pip','common'],['lily','frog','Lily','common'],
  ['mochi','turtle','Mochi','common'],['cloudy','sheep','Cloudy','common'],['quack','duck','Quack','common'],['truffle','pig','Truffle','common'],
  ['ember','fox','Ember','rare'],['hoot','owl','Hoot','rare'],['frost','penguin','Frost','rare'],['splash','otter','Splash','rare'],
  ['prickle','hedgehog','Prickle','rare'],['snooze','koala','Snooze','rare'],['bandit','raccoon','Bandit','rare'],
  ['zephyr','dragon','Zephyr','epic'],['aurora','butterfly','Aurora','epic'],['inkling','octopus','Inkling','epic'],['plume','peacock','Plume','epic'],['flora','flamingo','Flora','epic'],
  ['stardust','unicorn','Stardust','legendary'],['celeste','whale','Celeste','legendary'],['solara','eagle','Solara','legendary'],
];
const prod = JSON.parse(readFileSync('../idle-game/data/products.json', 'utf8')).species;
const DISH = { sweet: ['Berry mash','Berry tart','Honey toast','Celebration cake'], savory: ['Carrot stew','Omelette','Harvest feast'],
  green: ['Green bowl','Forest pie'], creamy: ['Milk pudding','Moon custard','Starlight stew'] };
const PNAME = { fluff: 'fluff', egg: 'eggs', milk: 'milk', feather: 'feathers', nectar: 'nectar' };
const USE = { fluff: 'the atelier', egg: 'the kitchen and the atelier', milk: 'the kitchen and the atelier', feather: 'the atelier', nectar: 'the kitchen and the atelier' };
const A = r => (r === 'epic' ? 'an' : 'a');
const out = PETS.map(([id, kind, name, rarity], i) => {
  const { p, fav } = prod[id];
  const dish = DISH[fav][i % DISH[fav].length].toLowerCase();
  const s1 = [
    `${name} is ${A(rarity)} ${rarity} ${kind} that makes ${PNAME[p]} once you have bonded.`,
    `Hatch ${name}, ${A(rarity)} ${rarity} ${kind}, and it starts making ${PNAME[p]} as your bond grows.`,
    `${name}, ${A(rarity)} ${rarity} ${kind}, makes ${PNAME[p]} for ${USE[p]}.`,
    `${A(rarity)[0].toUpperCase() + A(rarity).slice(1)} ${rarity} ${kind}, ${name} keeps making ${PNAME[p]} while you are away.`,
  ][i % 4];
  const s2 = [
    `Its favourite taste is ${fav}, so a dish like ${dish} earns double bond points.`,
    `It loves ${fav} dishes: serve ${dish} and the bond grows twice as fast.`,
    `Cook ${dish} for it: ${fav} is its favourite taste, which doubles the bond points.`,
    `A ${fav} favourite, it answers dishes like ${dish} with a burst of hearts.`,
  ][(i * 3 + 1) % 4];
  return { id, name, kind, rarity, product: p, favourite: fav, text: `${s1} ${s2}` };
});
writeFileSync('data/pets.json', JSON.stringify({ species: out }, null, 1) + '\n');
console.log(out.length, 'species'); console.log(out.slice(0, 4).map(o => o.text).join('\n'));
