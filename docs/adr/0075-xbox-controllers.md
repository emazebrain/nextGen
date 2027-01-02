# ADR 0075: Xbox controllers in the simple games

- Status: accepted (Baba, 2027-01-02: "Start with the eleven simple games")
- Date: 2027-01-02
- Builds on: ADR 0072 (the runtime reads a controller for its own buttons), ADR 0007 and 0009 (baselines)

## Context

All Library and Challenge Games should work with an Xbox controller. The first step is the eleven games that need only
one button or a push of the stick: Tunnel Rush, Block Crasher, It's Left It's Right, Down They Go, Picture Trail, In My
Skin, Coming Closer, Rider on a Storm, Rock or Rocket, Switch Station and Right on Time.

## Decision

1. **One reader.** `@emb/game-sdk/pad` turns a controller into presses and one steering value. The runtime reads it and
   gives it to a game as `ctx.pad`; a game that lists the input `gamepad` gets it. The app uses the same reader for its
   own buttons during a session. The racing games keep their own steering curve.
2. **One layout.** The stick or the arrows move, A is the main button, Start pauses. A game hears nothing while a card is
   open or in the moment after a lost life. Stopping a game early still needs the mouse, a finger or the keyboard.
3. **The hand stays the hand.** In My Skin and Coming Closer put Stop on the side opposite the trained hemisphere. On a
   controller the thumb of that side stops the picture: the arrows or the stick on the left, a round button on the right.
   The other thumb does nothing. The Stop button shows which one while a controller is connected. The clinical lead has
   not confirmed this yet.
4. **No game depends on the front buttons** (bumpers and triggers): Safari on iPad misreports them in full screen
   (WebKit bug 311151). For left or right answers the bumpers work too, where the browser reports them.
5. **A controller that disconnects** pauses a game that was played with it.
6. **Results say how a game was played.** Library games report `metrics.played_with` (touch, mouse, pen, keyboard or
   controller: the one most presses were made with). No migration: it is in the metrics that are already stored.
   Challenge Games keep their own, finer record.
7. **A controller has a baseline of its own** in the progress trend, like a new difficulty, so changing to one does not
   read as progress or decline. The chart marks the change. Results from before this count as played without one.

## Consequences

- Tried with a simulated controller only. A real one, over Bluetooth on an iPad and an Android tablet, is still to try.
- OPK: A starts and goes on, nothing else. Videos: A goes on, Start pauses an uploaded one. YouTube videos cannot be
  paused this way.
- Still without a controller: Peek Peek, Orbital Order, Catch Me If You Can, Beep Beep, Signal Keeper, Echo Keys, Star
  Route and Crowded Sky.
