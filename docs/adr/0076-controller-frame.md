# ADR 0076: Xbox controllers where things are chosen on the screen

- Status: accepted (Baba, 2027-01-02: "Continue updating the rest of the games to support Xbox controllers")
- Date: 2027-01-02
- Builds on: ADR 0075 (controllers in the simple games)

## Context

Eight games were still without a controller. In seven of them the player taps things on the screen: Peek Peek, Orbital
Order, Catch Me If You Can, Beep Beep, Signal Keeper, Star Route and Crowded Sky. Echo Keys has up to 13 keys.

## Decision

1. **A frame that jumps.** A push of the stick or the arrows moves a frame to the nearest thing that way
   (`nextSpot` in `@emb/game-sdk/pad`), and A chooses it. A free pointer under a thumb stick is slow.
2. **No side is nearer.** In the Challenge Games and Catch Me If You Can the frame waits in the middle, on nothing, at the
   start of every set. A test checks that every thing can be reached.
3. **Beep Beep:** A takes a vehicle, the arrows drive it, A lets it go, and that is one move, like a drag. Nothing has to
   be held down. B undoes, Y gives a hint.
4. **Echo Keys has five keys with a controller**, at every difficulty: ◀ ▶ X A B, as they lie from left to right. Speed
   and timing stay those of the difficulty.
5. **More time where the clock is short**, 0.6 s for each thing to reach. This is an estimate and nobody has measured it.
   Crowded Sky: 25 s instead of 15 for a sky and 4 s instead of 3 for a round (200 s becomes 290). Star Route: 20 s instead of 14 for a chart
   and 30 s more for the stars (235 s becomes 295). Signal Keeper: up to 290 s instead of 240. Orbital Order: 0.6 s more for each
   planet, unless the therapist set the time. What is on the screen does not change.
6. **The way a game begins decides its time.** In the Challenge Games the longer time goes to a player who practised or
   began with the controller. If most presses were then made another way, or the other way round, the game counts as
   "mixed", which is never compared with another one. Session Rules allows the longer time for everybody, and the game
   ends itself.
7. **The first card says how the controller works**, only while one is connected.

## Consequences

- With a controller these games also measure how well somebody moves the frame. Results are only compared with results
  made with a controller. Whether they should count at all in Signal Keeper, Star Route and Crowded Sky is for the
  clinical lead to say.
- A time for each try that a therapist sets in Catch Me If You Can or Beep Beep is not made longer.
- Tried with a simulated controller only.
