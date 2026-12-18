# vendor/three

Tree-shaken, minified ES-module build of three.js r187 (MIT, see `LICENSE`) with only what `world3d/` uses
(core classes, GLTFLoader, BufferGeometryUtils, SkeletonUtils, MeshoptDecoder). No network access at run time.

| File | SHA-256 |
|---|---|
| `three.bundle.min.js` | `5d5a267b16594edb5bf4f14ee1e49d85124bcf81251c099f144bf0e4053cf7d4` |

`scripts/lint.mjs` checks that this hash, the one in `MANIFEST.json` and the file agree. Update all three together.

## Rebuild / update
The toolchain lives outside the repository (nothing is added to package.json):

    mkdir ../three-build && cd ../three-build && npm init -y && npm i three@<version> esbuild@<version> --save-exact
    node <repo>/vendor/three/build-bundle.mjs <path to ../three-build>

The script scans `world3d/*.js` for `THREE.<Name>` and named imports, writes `entry.generated.js`, the bundle and `MANIFEST.json`.
Rebuild whenever world3d starts using a new three.js class, then paste the new hash in the table above and run `npm run check`.
