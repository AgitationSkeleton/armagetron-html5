# The Solid look

Solid pairs a low chase camera with rounded cycles, a navy grid and violet perimeter markings.

## What the research says about 1982 film CG

- **How the solids were rendered:** Most of the vehicle and arena shots came from MAGI's SynthaVision.
  - It was one of the first ray-casting renderers.
  - It built objects from boolean combinations of mathematical solids (boxes, cylinders, cones, spheres), not polygons.
  - The result was clean, hard-edged, solid-colour shapes with no texture detail.
- **Where the glow came from:** The glowing look of those films came mostly from backlit animation of the live-action scenes. That footage was shot in black and white and coloured with back lighting and filters. The computer imagery itself is crisp, so the look must not be a bloom filter.
- **The arena:** A light grid on a black ground. Trails are solid blocks of colour turning at right angles.

Sources:
- [Mathematical Applications Group (Wikipedia)](https://en.wikipedia.org/wiki/Mathematical_Applications_Group)
- [MAGI SynthaVision (People Behind the Pixels)](https://www.historyofcg.com/pages/magi-synthavision/)
- [6.2 MAGI (Ohio State graphics history)](https://ohiostate.pressbooks.pub/graphicshistory/chapter/6-2-magi/)
- [The Making of Tron (American Cinematographer)](https://theasc.com/article/the-making-of-tron/)
- [Light cycle (Wikipedia)](https://en.wikipedia.org/wiki/Light_cycle)

None of these describes the exact shading model. The look follows what is visible on screen, not a documented recipe.

## Rendering

Run `python web/tools/solid-assets.py` with Pillow from the project root before rebuilding if the artwork changes. The web package includes both sets of assets. At runtime the shell selects Solid in MEMFS and the SDL image cache before the engine starts. Switching looks reloads the page.

The body uses a UV atlas for the shell, glass, spine and metal inserts. Wheels use the default X/Z projection. Solid uses separate mipmapped strips for the two grid axes and draws a ground shadow along each trail. The perimeter spans 216 by 18 world units per repeat. Transparent pixels take the player colour. The canopy reflection and hub highlights are baked into the skins. The web renderer shades the cycle per vertex using an overhead light in model space. The print pass adds fixed dither to smooth gradients and preserves shadow detail and adds a cool midtone. Far keeps the elevated camera.

Use `?look=stock` for original assets, `?look=solid` for Solid and `?fx=0` to disable grading.

## Wording

The film look uses the Vio's Arcade server's wording: "derezzed" for "core dumped",
"self de-resolution" for "suicide", "Programs" for the AI team, plus a few others. It is in
language/web_film.txt, copied from the server's language/english_base.txt.
language/web_stock.txt has the stock wording. src/engine/eDisplay.cpp loads one or the
other whenever `SOLID_RENDER` changes. Frag messages from a server use the client's
strings, so the film wording shows online too.

## Sounds

The film look plays the arcade sound set (sound/ssio). The stock look plays the stock
engine, turn and crash sounds with the stock mixing. src/tron/gCycle.cpp and
gExplosion.cpp pick the set when each cycle is created.

## Music cues (Film look)

The Film look plays the arcade game's own cues, rendered from its sound program the same way as
its effects. `web/tools/prepare-ssio-music.py` writes them to sound/ssio:

| Cue | File | When |
|---|---|---|
| Charge-up | charge.wav (4 revs, 2 s) | Each round's start. It ends as the cycles move |
| Victory | 25.wav | Your team is the last one alive for a second (rounds without respawn), or wins the match |
| Failure | 27.wav | Your team has no cycle left (rounds without respawn) |
| Game over | 38.wav | The match is lost |
| Coin tune | 23.wav | A server's greeting (its message of the day), or an online room's first match |

They play only for a page with a player of its own in the game. The title screen's bot match,
the screensaver and spectators stay quiet. Match results (victory or game over at the end) are
known offline and when hosting. On a dedicated server only the round cues play. Settings >
Music cues turns them off (`FILM_MUSIC_CUES 0`). Code: src/tron/gGame.cpp, "THE FILM LOOK'S
MUSIC CUES". Checked by web/tools/film-cues-gate.steps.
