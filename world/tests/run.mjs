#!/usr/bin/env node
// Node test suite of the world module (no browser): contract + story maths, budgets, and the game's music tests (copied unchanged).
// Browser checks: node world/tests/smoke.mjs (headless Chrome, real WebGL).
await import('./contract.test.mjs');
await import('./budget.test.mjs');
await import('./music.test.mjs');
if(process.exitCode) console.error('\nworld tests: FAILED'); else console.log('\nworld tests: all passed');
