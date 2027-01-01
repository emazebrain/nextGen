# Canyon Run: look test

Step 1 of the racing game plan (approved 2027-01-01): one loop of desert road, to judge how realistic a racing game can look in a browser. It is not a game for the Library: no signs, no results, no patient data, and nothing imports it.

- `pnpm --filter @emb/canyon-run-spike dev` to drive it, `build` for one self-contained page in `dist/`.
- `node scripts/look.cjs <folder> [0-3] [names]` takes still pictures of the built page.
- Everything is drawn in code: surfaces are baked on the graphics card at start-up (`bake.js`), the canyon follows one road (`track.js`, `world.js`), and the car (`car.js`) stands in until a model is bought. The only library is Three.js.
- Effects used: surface noise, bumps, roughness and rust, contact shadows, soft sun shadows, light through cloth, haze in the air, glow, film colour (ACES). Water reflections are kept for the speed boats.
- The picture has four levels and picks one by itself. After a lap the page shows the pictures per second and the graphics card.

Not known from here: how smoothly it runs on a real laptop or TV. The pictures were checked on a computer without a graphics card.
