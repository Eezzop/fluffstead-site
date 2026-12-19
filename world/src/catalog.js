// What the showcase world shows. Pure data (no three.js, no DOM) so node tests and the asset build read the same list.
// Facts only: the 25 species, 4 growth stages and outfit ids are the game's own (idle-game/index.html PETS, STAGES, atelier.json).

/** The 25 species, in the game's order (common -> legendary). */
export const SPECIES = [
  ['biscuit', 'Biscuit'], ['waffles', 'Waffles'], ['clover', 'Clover'], ['nibbles', 'Nibbles'], ['pip', 'Pip'],
  ['lily', 'Lily'], ['mochi', 'Mochi'], ['cloudy', 'Cloudy'], ['quack', 'Quack'], ['truffle', 'Truffle'],
  ['ember', 'Ember'], ['hoot', 'Hoot'], ['frost', 'Frost'], ['splash', 'Splash'], ['prickle', 'Prickle'],
  ['snooze', 'Snooze'], ['bandit', 'Bandit'], ['zephyr', 'Zephyr'], ['aurora', 'Aurora'], ['inkling', 'Inkling'],
  ['plume', 'Plume'], ['flora', 'Flora'], ['stardust', 'Stardust'], ['celeste', 'Celeste'], ['solara', 'Solara'],
].map(([id, name]) => ({id, name}));

/** The pet that hatches, grows and gets dressed. */
export const STAR = 'biscuit';
/** The pet that runs in the footer scene (footer.js): same species and crown, so it is already in the browser cache. */
export const FOOTER_PET = 'biscuit', FOOTER_HAT = 'h_crown';
/** The closing scene of the home page (world.setFooter): the star with its crown and four small friends wander on the plaza at night.
 *  All five are adult species the collection already loads, so the scene adds no model files (only their Walk clip, ~2 KB each). */
export const FOOTER_CREW = [FOOTER_PET, 'mochi', 'pip', 'quack', 'nibbles'];
/** Game STAGES[i].sc: on-screen size of baby, young, adult, elder relative to the adult. */
export const STAGE_SCALE = [0.62, 0.8, 1, 1.12];
export const STAGE_NAMES = ['baby', 'young', 'adult', 'elder'];
/** File of a species at a stage (the adult keeps the plain name, as in the game). */
export const petFile = (sp, st = 2) => st === 2 ? `${sp}.glb` : `${sp}_${st}.glb`;

/** Game dye swatches (world3d/game3d.js dyeHex of the market dyes Rose, Mint, Sky, Lavender, Sunset). */
export function dyeHex(deg){
  const h = (((deg + 40) % 360) + 360) % 360, s = .65, l = .8, c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}
export const DYES = {rose: dyeHex(-40), mint: dyeHex(75), sky: dyeHex(150), lav: dyeHex(215), sun: dyeHex(305)};

/** Outfit looks cycled in the Dress section (and by cycleOutfit()). Ids are real game items (shop + atelier). */
export const LOOKS = [
  {hat: null, neck: null, face: null, back: null, dye: null},
  {hat: 'h_crown', neck: 'n_scarf', face: null, back: null, dye: null},
  {hat: null, neck: 'n_bandana', face: 'f_round_specs', back: null, dye: DYES.mint},
  {hat: 'h_flower', neck: 'n_bell', face: null, back: null, dye: DYES.rose},
  {hat: 'h_blossom_crown', neck: null, face: null, back: 'b_wing_cape', dye: DYES.sky},
  {hat: 'h_straw', neck: 'n_wool_scarf', face: null, back: 'b_seed_satchel', dye: DYES.lav},
];

const ACC = [...new Set(LOOKS.flatMap(l => [l.hat, l.neck, l.face, l.back]).filter(Boolean))];
const RANCH = ['barn', 'coop', 'well', 'windmill', 'market_stall', 'mailbox', 'lantern_post', 'hay_bale', 'signpost', 'pond', 'terrace_wall', 'stairs_stone', 'fence', 'fence_post', 'trough_water'];
const ENV = ['tree_round', 'tree_pine', 'bush', 'rock_a', 'rock_b', 'flower_cluster', 'mushroom', 'cloud_a', 'cloud_b'];

/** Every game file the world loads, relative to idle-game/assets/models/. */
export const ASSET_FILES = [
  ...[0, 1, 3].map(st => 'pets/' + petFile(STAR, st)),
  ...SPECIES.map(s => 'pets/' + petFile(s.id)),
  ...RANCH.map(n => `ranch/${n}.glb`),
  ...ENV.map(n => `env/${n}.glb`),
  ...ACC.map(n => `accessories/${n}.glb`),
];
export const ACCESSORY_IDS = ACC;
