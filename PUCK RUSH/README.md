# PUCK RUSH — Air Hockey

A fast-paced air hockey game you can play right in your browser. No install, no dependencies.

## Run the game

Double-click `index.html` (or open it in your browser). That's it.

## Controls

| Action | Input |
| --- | --- |
| Move your paddle | Mouse or touch (drag) |
| Catch a slow puck | Let a slow puck touch your paddle without swinging into it: it sticks to the paddle |
| Aim and shoot | While the puck is stuck: hold **left click** (or touch) to lift it, slow time down and show the aim line, then release to shoot |
| Pause / resume | `Space` |
| Restart match | `R` |
| Mute / unmute sound | `M` or the top-right button |
| Pause | `Esc` |

## Rules

- First to **7 goals** wins.
- You defend the bottom goal (cyan) and attack the top goal (magenta).
- Three difficulties: Easy, Normal, Hard (your choice is saved). Easy is a slower, less accurate rookie: it reacts late, often misjudges the puck's trajectory, only shoots straight without aiming precision, and makes occasional defensive mistakes. Normal and Hard anticipate the puck fully and use the complete strike planner.
- **Aim & shoot:** a slow puck that meets your paddle while you are not striking it sticks to the paddle. Hold left click to lift the puck, slow time down and aim: a dotted line with rail rebounds shows where it will go. Hold longer to charge (up to 0.6 s) and release to shoot. Swinging into a slow puck still hits it normally.

## Files

- `index.html` — page structure (HUD, canvas, overlays).
- `style.css` — neon theme, responsive layout, menus.
- `game.js` — game engine: puck physics, AI, canvas rendering, Web Audio sounds, particles.
- `music.js` — original procedural soundtrack (Web Audio API, no audio files): composition, instruments, sequencer and its public API.

## Technical notes

- Fixed-timestep physics (120 Hz) with an accumulator for stable behavior at any frame rate.
- AI with trajectory prediction, defensive positioning, and a strike planner that only swings from a reachable spot behind the puck (clear of rails, corners and its own goal) and predicts rail rebounds before choosing a shot. Difficulty profiles tune speed, reaction delay, positioning noise, trajectory anticipation, aim error, planner precision, allowed bank shots and automatic safety saves (see `DIFFICULTIES` in `game.js`).
- Rounded rink corners: the puck and paddles are constrained by straight rails plus four corner arcs, so a puck slides around a corner instead of being pinned in it by a paddle.
- Aim & shoot mechanic: a slow puck (≤ 600 px/s) that touches the player's paddle while the paddle is not driving into it (≤ 420 px/s toward the puck) sticks to the paddle. Holding left click or touch lifts the puck, eases the simulation into slow motion (time scale 0.28), displays a dotted aim line that previews up to two rail rebounds, a rotating reticle, a charge ring (full power after 0.6 s) and an on-ice hint. Releasing shoots at 1150–1780 px/s with a shockwave, directional streak and dedicated Web Audio sounds. The held puck slides around the paddle if squeezed against a rail or rounded corner. After release, the mouse switches to relative paddle tracking (the paddle stays put instead of chasing the aim cursor) until the cursor meets the paddle again; touch and pen map absolutely on the next contact. Swinging into a slow puck still performs a normal hit.
- Sound effects are synthesized with Web Audio (no audio files): mallet hits combine a rubbery low body, a filtered-noise transient and a short puck ring that scales with impact; wall bounces are duller low thuds; goal posts ring with inharmonic metallic partials; goals, wins and losses are short multi-layer stingers with a generated short reverb. Every hit gets slight pitch randomization so repeated contacts never sound mechanical.
- `music.js` plays a 32-bar original score at 112 BPM in A minor: pads, arpeggio, bass, drums, lead melody with a harmony layer, sidechain pumping, delay and generated reverb. Music is automatically lowered during play so it never masks the game's sound effects. Its API (`window.PuckRushMusic`) exposes `init(ctx)`, `start()`, `stop(fade)`, `setVolume(0..1)` and `setDuck(0..1)`; the Options menu offers a Music On/Off toggle and a volume slider (saved in `localStorage`).
- No external images: everything is drawn on the canvas.
- Orbitron / Rajdhani fonts load from Google Fonts; offline, the game falls back to system fonts.
