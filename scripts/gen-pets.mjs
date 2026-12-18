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
  const text = `${kind[0].toUpperCase() + kind.slice(1)} that makes ${PNAME[p]}. Loves ${fav} food.`;
  return { id, name, kind, rarity, product: p, favourite: fav, text };
});
writeFileSync('data/pets.json', JSON.stringify({ species: out }, null, 1) + '\n');
console.log(out.length, 'species'); console.log(out.slice(0, 4).map(o => o.text).join('\n'));
