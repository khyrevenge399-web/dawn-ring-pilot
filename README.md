# Dawn Ring Pilot

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/khyrevenge399-web/dawn-ring-pilot/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/khyrevenge399-web/dawn-ring-pilot/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)

An original browser flight game built for the [make.fun](https://make.fun/bounty/best-flight-game-20261219-1200) bounty **Make the best flight game**.

You are the dawn mail pilot of a small island. Thread your propeller plane through
eight glowing harbour rings over coast, patchwork fields, a winding river and a
sleepy village at first light — then line up and land on the home runway before
the morning bell runs out.

Chase view throughout: the aircraft stays in frame with its instruments lit, a
target ring or the runway ahead, and altitude, speed and heading always on the HUD.

## Play

Open `game/index.html` in a desktop browser (static files, no network, no build
step), or serve the folder:

```sh
node serve.ts
# then open http://localhost:8080
```

## Controls

- **← → / A D** — bank and turn
- **↑ ↓ / W S** — climb and descend
- **Shift / Ctrl (E / Q)** — throttle up / down
- **Mouse** — steer by pointing; hold the button for boost
- **P** pause · **R** restart · **M** mute · **Enter / click** take off

## Scoring

Each ring threaded scores 400–800 depending on how centred you pass through it.
A soft landing after all eight rings adds 1000 plus a time bonus. Landing early,
rough, or in the fields ends the flight; so does the morning bell.

## Layout

- `game/` — the playable game (`index.html` + `src/main.js`, canvas, no libraries)
- `screenshots/` — real renders of the game (`?shot=start|play|ring|end`)
- `main.ts` — hands the game in: copies `game/` and `screenshots/` to `/output`
  and writes `/output/dossier.json` with `vendor/makefun-game.ts`
- `vendor/makefun-game.ts` — the kit's library, unchanged

Licensed under the MIT License (see `LICENSE`).
