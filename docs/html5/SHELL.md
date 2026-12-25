# Our own menus (the shell)

The game page draws its own menus (`web/page/shell-ui.js`, markup and styles in
`web/shell.html`) over the running game, instead of using Armagetron's menus. There's no page
load between the menus and a game: the menus fade out over the game, which is already drawing,
and fade back in when it ends.

## How it works

- The engine still runs its own menus underneath, because they're how it waits between games.
  With `WEB_SHELL 1` (the browser build's default) they draw nothing (`src/ui/uMenu.cpp`), so the
  shell's background is the live arena.
- The first visit skips the language menu, first setup, welcome messages and tutorial round.
  `sg_WebShellFirstSetup` (`src/tron/gArmagetron.cpp`) applies what accepting the setup menu would
  do: the default config, DSL network rates and the cursor-key template. The shell sets the name
  and colour.
- The page drives the engine through `aa_web_shell_*` (`src/tron/gServerFavorites.cpp`):

  | Call | Effect |
  |---|---|
  | `aa_web_shell_play(1, "")` | Starts a local game with the SP_* settings the shell just sent |
  | `aa_web_shell_play(2, "host:port")` | Joins a server |
  | `aa_web_shell_leave()` | Ends the local game, or leaves the server |
  | `aa_web_shell_config("LINE")` | Applies one config line between frames |
  | `aa_web_shell_state()` | 0 starting, 1 at the menus, 2 local game, 3 online |

  A start is a blocking loop, so it can't begin inside a frame. The request sets
  `uMenu::exitToMain`, the invisible menus unwind, and `MainMenu()`'s first line starts the game.
- While the shell is open it owns the keyboard: a capture-phase listener stops every key before
  Emscripten's SDL sees it. In a game, Esc opens the shell's pause panel, not the game's menu.
- Esc pauses only the menu, not the game: the round keeps running underneath, like an online game.

## Settings (saved in the browser)

| Setting | Config lines |
|---|---|
| Controls | WASD is always on, added to the arrow keys: A/D turn, S brakes, Q/E glance |
| HUD | Simple (score, rubber, enemy/friend count), Full (everything), Off (`SHOW_HUD 0`) |
| Camera | Near, normal or far (the stock distances times 0.55, 0.8 or 1) |
| Look | Film (the default, `SOLID_RENDER 1`: Solid models, textures and arcade sounds) or Stock Armagetron (stock models, textures and sounds); see [LOOK.md](LOOK.md) |
| Minimap | Off or a corner (`MINIMAP`, `MINIMAP_POS`), and a size (`MINIMAP_SIZE`) |
| Title screen | Bots playing (the default) or an empty arena |
| Screensaver | Manual only, or after 1, 3 or 10 idle minutes at the main menu |
| Name, colour | `PLAYER_1`, `COLOR_R_1` / `COLOR_G_1` / `COLOR_B_1` |
| Relay | Saved, and added as `?bridge=` (the page restarts once to pick it up) |

## Turning it off

`?shell=0` brings back Armagetron's own menus. The shell's "the game's own menus" link does the
same without a reload, and the MENUS button in the corner comes back. The inherited gates in
`web/tools/*.steps` that walk the game's menus with keys need `?shell=0` now.

## Tested

`web/tools/html5-shell-gate.steps`, headless, fresh profile. States went 1 (our menus, no first-run
screens), then 2 (local deathmatch), then Esc opened our pause panel, Leave went back to 1, and
Vio's Arcade went to 3 (online, the server's message of the day showing). A portrait phone (390×844)
started a game with a real touch tap.

## Chat and other in-game prompts

The shell hides the game's own menus only between games (`AA_WEB_SHELL_HIDES_MENUS`,
`src/ui/uMenu.h`). In a game, prompts the game opens itself still draw. That covers the chat
line on T and the console. While one is open, `aa_web_shell_menu_open()` returns 1, and
the page leaves Escape to the game so it closes the prompt instead of opening our pause panel.

## Controls added in the browser build

| Input | What it does |
|---|---|
| Middle mouse button | First/third person (`WEB_FIRST_PERSON`). The choice holds across respawns |
| Mouse wheel | Moves the outside camera closer or farther, 0.35x to 4x (`WEB_CAMERA_CLOSER` / `_FARTHER`). In first person it zooms the field of view |
| M | Shows or hides the minimap (in a game, not while typing) |

The mouse binds use the engine's mouse pseudo-keys, whose numbers the page gets from
`aa_web_mouse_key()` (src/emscripten/eWebPage.cpp). The camera actions are in
src/engine/eCamera.cpp, guarded by `AA_WEB_CLIENT`.

The "Press <key> to ..." tooltips are switched off in the browser build
(`uActionTooltip::Help`, src/ui/uInput.cpp).

## Split screen

SPLIT SCREEN on the main menu (desktop only; hidden on touch screens) sets up a local
match for 2 to 4 players and starts it:

- **Match:** mode (deathmatch with respawn, or rounds where the last one standing wins),
  bots (0 to 8), teams (free for all, or players vs bots), time limit, and kills to win or the number of rounds.
- **Each player:** name, colour, a keyboard layout and a gamepad. Player 1's name and
  colour are the ones in Settings.

Keyboard layouts: WASD (A/D turn, S brake, Q/E glance), Arrows (left/right turn, down
brake), IJKL (J/L turn, K brake, U/O glance, I back) and Numpad (4/6 turn, 5 brake, 8
back), or none. A layout nobody picked is unbound for the match (`PLAYER_BIND NONE`), and
so are the stock config's own player 2 keys (Z X W R F, Space). START refuses a setup
where two players share a layout or a pad, or a player has neither.

The setup is saved as `h5.split`. The main menu's modes and online play are one player,
with WASD, the arrows and every pad on player 1. The split keys stay until the match ends
or another game starts.

## Gamepads

web/page/gamepad.js polls the browser's Gamepad API. In a one-player game every pad
drives player 1; in a split-screen match each pad drives the player it was assigned to
(pads on the same player are combined). The pad's controls go straight to that player's actions through
`aa_web_pad()`, with no key events.

| Pad | In a game | In our menus |
|---|---|---|
| D-pad, left stick | Turn (down brakes) | Move, change a choice |
| LB / RB | Turn | |
| A, RT | Brake | Select |
| B | Glance back | Back |
| Right stick | Glance left/right; up/down camera distance | |
| X or R3 | First/third person | |
| Y | Switch view | |
| Start / Back | Menu | Back / resume |

Pads the browser doesn't map (mapping `""`) often send the D-pad as a hat on their last
axis. That is decoded, and axes are measured against where they rest when the pad is
first seen.

## Minimap

src/tron/gHud.cpp draws it in each view, after the HUD. It shows the arena's rim, every
trail in its cycle's colour, and a pointer for each living cycle; your own pointer is
outlined in white. North is up. The map keeps the arena's proportions, so any map size
fits its square.

## The title screen and arenas

Behind the menus, four bots play the screensaver's match while player 1 watches
(`BACKDROP`, web/page/shell-ui.js). Nothing is written over it: no HUD, minimap, chat,
kill feed or names over the cycles (`FADEOUT_NAME_DELAY 0`). The arena changes every 75
seconds, from the next round. Settings > Title screen turns it off (Empty arena).
`AA_SHELL.state()` reports 1 while it runs, as at the menus.

Any start leaves that match first: `aa_web_shell_play` during a game ends the game,
holds the config lines queued after it, and starts once the game is gone
(src/tron/gServerFavorites.cpp). `aa_web_shell_games()` counts starts, so the page can
tell the bot match from the game asked for next. "Starting..." covers the wind-down.

DEATHMATCH and CLASSIC open a screen that asks for the arena, its size (Small, Medium,
Large, Huge: `SP_SIZE_FACTOR` -4 to -1), the bots, the time limit and the score to win.
Each mode saves its own choices. Split screen asks for the arena and size too.
Hosting a local game offers the presets only.

The arenas are web/page/arenas.js: the classic square and seven presets with walls
(Pillars, Crossroads, Core, Halls, Rings, Islands, Gates), plus Random, which builds a
new layout from a seed: an outline, a centre piece and pieces mirrored across both axes.
Walls are solid: a map wall is a line with no thickness, so every open line (a bar, a
corner, an arc) is written as the outline of a box 10 units wide around it.
Spawns go where nothing is close and the way ahead is clear, spread as far apart as they
go. Each arena is written as a map file under /data/resource/Armagetron_HTML5/arena/ and
picked with `MAP_FILE`. The arena screen previews the layout, and Random plays the
layout shown (NEW LAYOUT rolls another). Checked by web/tools/title-backdrop-gate.steps.

## Multiplayer, rooms and scores

Laid out like ShareDoom's. The main menu has MULTIPLAYER and SCORES. MULTIPLAYER offers:

- Host a game
- Join by code
- Find game
- LAN, and Bluetooth in the Android app
- Vio's Arcade: joins the Vio's Arcade dedicated server straight away, through the relay (the legacy path)
- Split screen

Rooms live on the game server (server/, a Cloudflare Worker at tronserver.viosarcade.xyz;
server/README.md). The page side is web/page/online.js.

- **Host a game:** a room name, privacy (public, password, invite only) and the start rule
  (everyone ready, or the host decides).
- **Find game:** one card per room. Each card shows a cycle icon per place, in the rider's
  colour or team colour; bots are dimmed and open places are outlines.
- **The room:** players, chat, the game (an arena picture, mode, arena, size, bots, limits,
  privacy; the host edits), the code with COPY LINK (`?room=CODE`), and START / READY /
  JOIN THE GAME / LEAVE ROOM.
- **The game:** the host's own game hosts the match (`aa_web_shell_play(3)`). The room relays
  every datagram (web/page/lan.js, the 'room' link). In a game the host's engine sends its
  roster (`aa_web_lobby_players`) every 2 s, so the list shows live colours, teams and bots.

Scores: match results and kills/deaths, with KDR, by week or all time. The page reads kills,
deaths and the match winner from the ladder log (`CONSOLE_LADDER_LOG 1`) and records its own
player with a one-use token from the server.

- Offline matches record the page's own player.
- In a room, the host's game sees every kill. The host sends the results, and each page
  records its own player.
- Only players with a name set in Settings are recorded.

Checked by web/tools/online-room-gate.steps: two pages, one of them in an iframe on another
origin.

## Screensaver

Two bots at full strength duel round after round while player 1 spectates
(`SPECTATOR_MODE_1 1`). The HUD is off, and limits are set so high that the match never
ends; if it ever does, another starts. It ends only from its menu: Esc (or Start on a pad)
opens it, and END SCREENSAVER restores the settings. Other keys are kept from the game, so
nothing makes player 1 join.

Bot colours follow Retrocycles' order: yellow, teal, pink, grey, white, green, blue,
orange, magenta, sky blue, then the rest (src/tron/gAIBase.cpp). Retrocycles uses the
stock picker. Given its player colour (purple) and grey floor, the picker produces that
order. The web build uses it as a fixed list and skips any colour too close to one
already in the game. Local free-for-all games also stopped adding bots every round:
each bot has its own team there, and the count now includes them.

Tested headless: web/tools/html5-features-gate.steps covers the minimap, the middle
click, the wheel, M, two-player split screen from its menu and the screensaver.
web/tools/split-keys-gate.steps checks that the menu's key choices reach the game.
web/test/gamepad-split.test.mjs covers the pad mapping and web/test/split-menu.test.mjs
the split-screen setup.

## Mouse and touch in the classic menus

In the game's own menus ("classic menus", and its in-game menus), moving the mouse
selects the row under it and a left click activates it, the way Enter does. On a row
with a value, a click right of the centre line steps to the next choice and left of it
to the previous one. The right button goes back, and the wheel moves the selection
(src/ui/uMenu.cpp, `uMenu::Point`). On a phone, a tap on a row does the same as a click
(`aa_web_menu_tap`); a tap anywhere else is still Enter. Checked headless by
web/tools/menu-pointer-gate.steps and, with `--mobile`, web/tools/menu-touch-gate.steps.

## Phones

**Landscape:** while you drive, each half of the screen still steers that way. A round
button in each lower corner shows where the turns are. BRAKE sits above the right turn
(it holds the down arrow), and VIEW above the left one switches first/third person
(`aa_web_pad`, bit 64). These controls show only while your cycle is alive.

**Portrait** is the Game Boy layout again: the picture on top and a pad below it. In menus
the pad is the cross with Enter and Esc; while you drive it becomes two big halves (left
turns left, right turns right), a hold-to-brake bar and a small esc. Holding the picture
looks around.

**The layout follows the phone.** Turn it and the page switches between portrait and
landscape at once, with no reload and no "turn your phone" cover. The game reads the
picture's shape once, when it starts, so turning only moves the picture: a game started
upright keeps its square (centred between the corner buttons when sideways), one started
sideways keeps its wide picture (above the pad when upright; `AALayout.pictureBox`). The
menu up/down arrows on the right edge are gone (our menus take taps, and a tap on the
picture picks a row of the game's own menus), and so is the layout button.
`?layout=portrait|landscape` still forces a layout, for the gates. Checked headless by
web/tools/landscape-gate.steps.

## Touch controls

**Who gets them.** The page shows touch controls on a phone or tablet: the Android app, a
finger as the main pointer (`(hover: none) and (pointer: coarse)`), a phone or tablet
browser (Android, iPhone, iPad, iPadOS's desktop user agent with touch points), or a touch
screen with no mouse at all. A touchscreen laptop with a trackpad does not get them.
`?touch=1` / `?touch=0` still override everything (`AALayout.decideTouch`, tests in
web/test/layout.test.mjs).

**Settings > Touch** (shown on touch devices only, laid out like ShareDoom's Touch
Controls screen; saved as `h5.*`, web/page/touch-prefs.js). Every change applies at once,
in a menu or mid-round:

| Setting | Key | Choices |
|---|---|---|
| Touch controls | `h5.touch` | On touch screens (default), Always, Off |
| Layout | `h5.orient` | Follow the phone (default), Always portrait, Always landscape |
| Steering | `h5.tscheme` | Screen halves (default), Buttons only, Swipe, Pad |
| Brake button | `h5.tbrake` | On (default), Off |
| Button size | `h5.tsize` | Small, Medium (default), Large (landscape buttons) |
| Controls opacity | `h5.topacity` | 20, 40, 60, 80, 100 % (default) |

Steering schemes:

- **Screen halves**: landscape, each half of the screen turns that way and the round
  buttons show where; portrait, the driving pad's two halves. What the page always did.
- **Buttons only**: landscape, only the round buttons turn and the rest of the screen does
  nothing (no turn from a stray thumb); portrait, the driving pad as above.
- **Swipe**: a stroke left or right anywhere turns once; carried on twice as far it turns
  again (a U-turn), and a stroke down holds the brake until the finger lifts or strokes
  back up (`AATouchInput.swipeMove`). Landscape uses the whole screen under the buttons;
  portrait turns the two halves into one stroke area above the brake bar.
- **Pad**: landscape, ◀ ▶ side by side in the lower left with BRAKE under them, VIEW in the
  lower right; portrait, the Game Boy cross and Enter/Esc stay while you drive.

**Always portrait / landscape** keeps that layout however the phone is held; the Android
app also locks the screen that way through `AAOrientation` (MainActivity.java, kept for the
next start) and a browser in full screen through `screen.orientation.lock`. Touch
controls Off on a phone hides the layer at once; Always on a computer reloads the page,
because the controls are built only when the page loads on a touch device or with the
setting on. Checked headless by web/tools/touch-settings-gate.steps (not on real phones).

**Settings on a short screen** use two columns with tighter rows and type, so a phone
held sideways shows every setting without scrolling. Settings still scroll if a screen
is smaller than that.

## Local games: Wi-Fi and Bluetooth

LOCAL GAME on the main menu hosts or joins a game between devices in the same place.

- **In the apps (Android, desktop) Wi-Fi needs no relay.** They open real UDP sockets
  (LocalUdp.java, app/desktop/lan-udp.js): the host listens on the game port, 4534, and
  answers discovery broadcasts on 4539 ("AAH5?" / "AAH5!" + name, port, players);
  joiners broadcast on every local network and list who answers, or type an address.
  The game's datagrams then go straight between the devices, as plain Armagetron UDP, so
  a stock Armagetron client on the network can join a host at its address too. The pause
  menu shows the host's address. web/tools/lan-udp-gate.steps checks this path with no
  relay, using a stand-in for the apps' socket bridge.
- **In a browser tab** (no sockets) the relay introduces the players instead, below.
- **Host on Wi-Fi:** your own game runs the match (`sg_HostGame`, the engine as a
  server that also plays) and gets a four-letter room code, shown in the pause menu.
  Pick the mode and bots first. The settings are the multiplayer ones
  (`lanMatchLines`, with `TALK_TO_MASTER 0`).
- **Join:** games on the same network are listed by themselves; a room code also works.
- **Bluetooth** (Android app only): HOST OVER BLUETOOTH makes the phone visible for five
  minutes; FIND BLUETOOTH GAMES lists nearby phones, and you pick the host. The phones do
  not need to be paired first.

How it works (web/page/lan.js): to the game every peer is a host name, `p2p-host` for a
joiner and `p2p-<id>` on the host. While a local game is set up, web/library_bridge.js
binds sockets without the relay and hands every datagram for those names to lan.js, which
carries it over a WebRTC data channel (unordered, no retransmits, like UDP) or, for
Bluetooth, an RFCOMM link (LocalBluetooth.java, two-byte length then the bytes). The relay
only introduces Wi-Fi players (bridge/lobby.mjs on `/lobby`: list, room codes, and the
WebRTC offer, answer and ICE candidates). No game traffic goes through it, and there is no
STUN or TURN server, so a link only forms on one local network. "Same network" means the
same public IPv4 address or IPv6 /64 as the relay sees it.

The engine side: `aa_web_shell_play(3)` hosts, `AA_NO_HOSTING_FROM_A_PAGE` lets a page host
while lan.js is active (`eWebNet::CanHost`), and `nSocket::CheckNewConnection` reports the
listening handles then.

Checked headless by web/tools/lan-gate.steps: a second game in an iframe hosts, the first
lists it, links and joins, and the host counts two players. Bluetooth is untested: it needs
two Android phones.

## Spectating: the auto camera

Settings > Spectating, Auto camera by default (`SPECTATOR_AUTO_CAMERA`, src/engine/eCamera.cpp).
While a player only watches (spectator mode, the screensaver), the camera cuts every 6 to
11 seconds between shots of the cycle it follows: a high chase, a side track at an angle,
a distant near-isometric view, a low shot from ahead looking back, a fixed trackside
camera the cycle drives past, and a high steep view. Any camera control (first person,
zoom, glance, switch view, the turn keys) gives the camera back to the player for 30
seconds; first person turns the director off. Shots stay inside the arena: clamped to
the rim's bounds, and pulled in short of a rim wall between the cycle and the camera.

Settings > Spectator text, Hidden by default (`SPECTATOR_HIDE_TEXT`): while watching, the
chat, kill feed and winner text are not drawn (src/render/rConsoleGraph.cpp); typing a
chat line still shows it. In the screensaver those controls work;
only Enter, T, B and the console keys are kept out, so watching never turns into joining.

## Settings for pages that record bot matches

Two web-only settings (`AA_WEB_CLIENT`), sent like any shell config line before a screensaver starts, for
example by a page that records four-bot matches.

- `WEB_AI_SLOT <n> <r> <g> <b> <name>`: the n-th bot (1-based, in the order bots join) gets this name and
  colour (0-15 a channel). `WEB_AI_SLOT_CLEAR` forgets the roster. A bot takes the first slot whose name
  nobody in the game has yet, and prints `[AISLOT] <n> <log name> <name>` to the console, so a page can
  match the ladder log's names (src/tron/gAIBase.cpp, `gAIPlayer::WebDress`).
- `SPECTATOR_FOLLOW <name>`: while player 1 only watches, the camera goes to that player's cycle whenever
  it is alive, so every round starts on it; while it is dead the camera moves on as usual
  (src/engine/eCamera.cpp). An empty name turns it off.

With `CONSOLE_LADDER_LOG 1` the ladder log (NEW_ROUND, DEATH_FRAG, DEATH_SUICIDE, ROUND_WINNER, ...) is
printed to the console as `[L] ...` lines, and `FADEOUT_NAME_DELAY -1` keeps every rider's name over the
cycle. Neither setting is saved.

## Pausing

The menu (Esc) stops the clock in an offline game (`aa_web_shell_pause`, the engine's own
`se_PauseGameTimer`). Online games, and a local game you host, keep running.

## The floor on phones and big arenas

The floor's texture coordinates are world positions over the grid size, and the browser
build's fragment shaders run at mediump, which phone GPUs honour with 16-bit floats. On a
big arena (Vio's Arcade grows the map with the player count) those numbers reached the
hundreds and the grid smeared and broke apart on phones. The texture origin now moves, in
whole cells, to the cell under the camera (`se_FloorTextureOrigin`, src/engine/eDisplay.cpp),
so the numbers stay small where the player looks, on any arena size.
