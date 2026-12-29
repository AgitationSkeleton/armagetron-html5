# Release notes

Each release's notes are its own section below, newest first. The release
workflow (`.github/workflows/release.yml`) puts only the section whose
heading matches the tag's version on the GitHub release, so add a section
here before tagging.

## 0.4.7

- Much faster on phones: the lightcycles are drawn in one go instead of point by point, and the wall sensing that every cycle and bot does each frame no longer takes a slow path in the browser. On a CPU slowed to phone speed this cut the game's work per frame by more than five times.
- A frame that runs a little long no longer waits for the next screen refresh, so a phone that can't quite keep 60 fps no longer drops straight to 30.
- Settings › Touch › **Orientation** (formerly "Layout"): Always landscape or Always portrait. The Android app locks the screen that way; in a phone browser the game goes full screen so the lock can hold. iPhones can't lock a web page, so there the setting only picks the layout.

## 0.4.6

- Split screen is laid out like ShareDoom's: choose how many players, then for each player a controller (gamepad, keyboard layout or touch screen), a name and a colour, then the match settings, then the views.
- Connected gamepads are offered first, then the touch screen on phones and tablets, then keyboard layouts.
- The view options appear only when they apply: Two views for two players, and Seats and Orientation only when a touch player is one of the two.
- The Split Screen button now shows on touch devices too.

## 0.4.5

- Touch split screen: two to four players on one phone or tablet, each with their own touch controls over their own view.
- Seats: with two players, Facing turns player 2's view, HUD and controls around for someone sitting across the table; Same way keeps both upright.
- Orientation: Auto, Portrait (views stacked) or Landscape (side by side), held while the match runs.
- Rooms in the address bar: while in an online room the address shows `?room=CODE`, so it can be copied and shared; opening a `?room=CODE` or `?join=CODE` link joins that room.

## 0.4.4

- Players' chat shows at the top of the screen (the last five lines, 12 seconds each) while the console's other lines stay hidden.
- The minimap fades a dead cycle's walls out with the world's instead of keeping them.

## 0.4.3

- Enter in an online room's chat box no longer throws an error (seen on iOS as "undefined is not an object (evaluating d.room)").
- The console's lines show only while the console is open (~); joining a server on a phone no longer shows it.
- On a phone, a tap while on a server is no longer Enter (it opened chat and the keyboard).

## 0.4.2

- Phones and tablets: the game waits for the display's next frame instead of a timer, for smoother turning and online play on 90/120 Hz screens, and draws at most 1600×900 worth of pixels. Desktop is unchanged; `?pace=raf` or `?pace=timer` chooses.
- Online names: the server's name rules are stricter, and an address that sends a refused name is ignored for 20 days.

## 0.4.1

- Touch: the round controls stay after a crash, so a tap no longer opens chat and the phone keyboard; the Layout setting applies at once.
- Camera: the watching camera moves around arena walls instead of flattening them.
- Spectating: saving settings while watching no longer puts player 1 into the match; Spectator text: Hidden also hides the names over the cycles.
- Title screen: no console text behind the menus while its match loads.

## 0.4.0

- Title screen: a bot match plays behind the menus.
- Arenas: seven presets plus a random generator, each in a chosen size; walls are solid boxes. Deathmatch and Classic get bot, time and score settings.
- Online: host a room, join by code or find rooms, plus a score board with match results and KDR. Vio's Arcade joins its server directly.
- Film look: charge-up, victory, failure, game over and coin music cues.
- Touch: controls offered on phones and tablets, portrait and landscape layouts, steering schemes, button size and opacity.
- Relay: security fixes; `UPDATE-RELAY.bat` updates and restarts it on Windows.
- Settings: no relay field; text boxes are not focused automatically on touch screens.

## 0.3.0

The first public release.

- Deathmatch and Classic against bots, online on Vio's Arcade, local games over Wi-Fi or Bluetooth, split screen for up to four players, and a bot screensaver.
- Film look (default) or the stock Armagetron look, minimap, simplified HUD, first-person and zoomable cameras, and an automatic spectator camera.
- Touch controls on phones and tablets, gamepads everywhere, and mouse and touch in the classic menus.
