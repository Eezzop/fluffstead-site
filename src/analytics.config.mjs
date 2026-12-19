// The ONLY place the Google Analytics 4 measurement ID of this site lives.
// While it is the placeholder below, analytics is a complete no-op: no banner, no footer link, no script, no Google host in the CSP.
// To activate: replace the value with the real ID (G-XXXXXXXXXX shape) and run `npm run check`.
// (The game at play.fluffstead.com is a separate repo with its own data stream and its own measurement ID.)
export const GA_PLACEHOLDER = 'G-XXXXXXXXXX';
export const GA_MEASUREMENT_ID = 'G-B9TSZ49FJS';

// Production host(s) where the loader may run (anything else, such as localhost or *.vercel.app previews, never sends a hit).
export const GA_ALLOWED_HOSTS = ['www.fluffstead.com'];
// Flip to true only when the game (play.fluffstead.com) really ships analytics with its Privacy tab and the in-game Account deletion:
// /privacy/ then also describes the game side. While false, the page covers this website only and deletion is by e-mail.
export const GAME_ANALYTICS_LIVE = false;
