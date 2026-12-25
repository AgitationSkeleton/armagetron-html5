# An external controller for one AI slot (plan)

Status: a design, not built yet. This page specifies two small, browser-only engine features. They
let a page give one AI player its own tuned character and, optionally, its own decision-maker
written in JavaScript. The stock AI stays the base policy. Typical uses:

- bot matches where one rider is driven by a controller that learns across matches;
- AI experiments without rebuilding the engine;
- A/B tests of AI tunings.

Both features follow the pattern of `WEB_AI_SLOT` (`src/tron/gAIBase.cpp`, under `AA_WEB_CLIENT`):
- they are config lines that a page sends through `aa_web_shell_config("LINE")`;
- they do nothing unless they are set;
- native builds are unchanged.

## How the stock AI decides (for reference)

- `gAIPlayer::Timestep` decides when to think next. It uses a "concentration" model driven by the
  character's reaction property.
- `gAIPlayer::Think()` casts `gAISensor` rays to the front, left and right. It then runs the
  current state's routine (`ThinkSurvive`, `ThinkTrace`, `ThinkPath`, `ThinkCloseCombat`, with
  `EmergencySurvive` when the way ahead closes).
- Every decision ends in `ActOnData(ThinkDataBase{turn, thinkAgain})`. That function records the
  decision through `tRecorder` and then calls `Object()->Turn(turn)`. It is the single place where
  a decision becomes an action.
- A character (`gAICharacter`, from `config/aiplayers.cfg`) has 13 integer properties:

  | # | Name | Meaning |
  |---|---|---|
  | 0 | reaction | Reaction speed |
  | 1 | emergency | Reaction in an emergency |
  | 2 | range | Viewing range |
  | 3 | trace | Wall tracing |
  | 4 | close | Close combat |
  | 5 | path | Pathfinding |
  | 6 | loop | Detecting closed areas and closing enemies in |
  | 7 | enemy | Evading or crossing enemy cycles |
  | 8 | tunnel | Avoiding dangerous tunnels |
  | 9 | trace-detect | Reacting to enemies tracing its wall |
  | 10 | start state | The state it starts in |
  | 11 | start straight | How long it drives straight at the start |
  | 12 | state change | Time before the first state change |

  The IQ is a weighted sum of these properties. `SetNumberOfAIs` adds the best-fitting free
  character first (`BestIQ`), one character per AI.

## Feature 1: a character for one roster slot

```
WEB_AI_SLOT_CHARACTER <n> <p0> <p1> ... <p12>    roster slot n (1-based, as in WEB_AI_SLOT) uses
                                                 these 13 properties instead of its stock character's
WEB_AI_SLOT_CHARACTER <n> -                      back to the stock character
```

- Applied when the AI is dressed for slot `n` (`gAIPlayer::WebDress`).
- `WEB_AI_SLOT_CLEAR` also clears it.
- The AI prints `[AICHAR] <n> <p0> ... <p12>` so a page can confirm what the AI is using.
- Values are clamped as the stock loader allows: 0-10, with range up to 30.

**Implementation note.** `BestIQ()` finds the characters already in the game by pointer
arithmetic over `gAICharacter::s_Characters`:
`ai->Character() - &gAICharacter::s_Characters(0)`. If `character` pointed at a separate object,
that index would land out of range and write past the `inGame` array. Appending to
`s_Characters` is no safer, because the array may reallocate and leave other AIs' pointers
dangling. So:

- `character` keeps pointing at the stock row that `BestIQ` handed out;
- the player stores the override (`int webProps[AI_PROPERTIES]; bool webPropsSet;`);
- every read of `character->properties[X]` goes through an accessor `Prop(X)`. There are about
  25 reads, in `gAIBase.cpp` only, including the ones that read *another* AI's character in
  `CycleBlocksWay`. The accessor returns the override when one is set.

## Feature 2: an external decision-maker for one roster slot

```
WEB_AI_SLOT_EXTERNAL <n> 1    the AI in roster slot n asks the page before acting on each decision
WEB_AI_SLOT_EXTERNAL <n> 0    off (the default)
```

- **When.** In `gAIPlayer::Think()`, once the stock routine has filled `ThinkData`, and before
  `ActOnData` records and executes it.
- **Hook.** For an AI marked external, the engine calls a JavaScript function synchronously
  through `EM_JS`:

  ```js
  // set by any page script; absent = the stock AI decides
  globalThis.AA_EXTERNAL_AI = function (obs) {
    // return undefined / null to keep the stock decision, or
    return { turn: -1 /* left */ | 0 /* none */ | 1 /* right */, again: 0.25 /* s, optional */ };
  };
  ```

- **Observation.** A plain object, built in C and filled through a small exported struct, so no
  per-call string formatting. All positions and directions are in arena units, relative to this
  cycle where marked.

  | Field | Meaning |
  |---|---|
  | `slot`, `t` | Roster slot; game time (s) |
  | `x`, `y`, `dx`, `dy` | Position; heading (unit grid direction) |
  | `speed`, `rubber`, `rubberMax`, `braking` | Movement state |
  | `canLeft`, `canRight` | `Object()->CanMakeTurn(-1/1)` |
  | `rays[k] = {angle, dist, hit}` | 5-8 sensor casts relative to the heading (at least front, ±45°, ±90°). `hit`: 0 nothing in range, 1 own wall, 2 another cycle's wall, 3 rim |
  | `stock = {turn, again, state, emergency}` | What the stock AI decided this time |
  | `enemies[i] = {rx, ry, rdx, rdy, dist, alive}` | Up to 3 nearest other cycles, in this cycle's frame |
  | `alive`, `players` | Cycles alive and in the round |

- **Validation.** The engine checks the return value:
  - `turn` must be -1, 0 or 1. A turn the cycle can't make (`CanMakeTurn` false) is dropped.
  - `again` is clamped to [0.02, 1.0] s, then passes through the existing "think before the next
    wall" sanitising in `ActOnData(ThinkData&)`.
  - A missing function, a thrown exception, or a non-object return keeps the stock decision. The
    hook is wrapped in try/catch on the JS side of `EM_JS`.
- **Recording.** The override is written into `ThinkData` *before* `ActOnData` runs. `tRecorder`
  therefore records the decision that was really made, and playback reproduces it. Playback
  never calls the page.
- **Cost and timing.** One call per think of that AI only, a few per second. The call is
  synchronous and must stay so: no promises or async work inside the handler. The engine doesn't
  wait on anything else.
- **Logging.** With `WEB_AI_SLOT_EXTERNAL` on, each overridden decision prints
  `[AIEXT] <n> <t> <stock turn> <new turn>`. A page can count overrides, and a test can check that
  a deferring controller changes nothing.

## A controller that learns (example design, page side)

The engine only provides the hook. One practical controller:

1. Start from the stock decision.
2. Score each action (stock, left, right, straight) with a small model. For example, a logistic
   model per action over quantised ray distances, enemy proximity, rubber and speed, predicting
   "crashed within 2 s".
3. Switch away from the stock action only when another action's predicted risk is lower by a
   margin **and** its ray in that direction clears a minimum distance. This veto means the
   controller never steers into a wall the stock AI was avoiding.
4. After each round, label the decisions in the last 2 s before a crash as bad and the others as
   survived. Update the weights, and keep them on the page side (for example in a file the page
   loads and saves).

Since the stock AI is the fallback, a controller that has learned nothing plays exactly like the
stock AI.

## Files touched

- `src/tron/gAIBase.h`, `src/tron/gAIBase.cpp`: the two config items, the `Prop()` accessor, the
  `EM_JS` hook, and the log lines. Everything is under `AA_WEB_CLIENT`.
- No changes to the shell, the page or the network code. A page enables the features with config
  lines and a global function.
- `src/tron/AGENTS.md`: one line about the new config items, per the repo's AGENTS.md rule.

## Test plan (headless browser, no input)

1. **Neutral.**
   - `WEB_AI_SLOT_CHARACTER` with the stock row's own values gives the same round results as no
     override, for a fixed random seed where the build allows.
   - `WEB_AI_SLOT_EXTERNAL 1` with a controller that always returns `null` prints no `[AIEXT]`
     lines and gives the same results.
2. **Robustness.**
   - A controller that throws, returns garbage, or always asks for an impossible turn: the AI
     keeps playing, with no crash and no stall.
   - A controller that always returns `turn: 0` makes that AI crash sooner, but the match goes on.
3. **Effect.** 20 four-AI matches with an override character or controller against the stock AI.
   Compare round wins, survival rank and own-wall suicides per round.
4. **Native build.** It compiles unchanged and the config items don't exist there.

## Effort

- Feature 1: about 1 day, most of it the `Prop()` accessor refactor and its checks.
- Feature 2: about 1-1.5 days for the hook, the observation struct and the tests.
- A learning controller like the example: 2-3 days, outside the engine.
