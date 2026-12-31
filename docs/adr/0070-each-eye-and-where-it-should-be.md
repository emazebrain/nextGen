# ADR 0070: Each eye on its own, and where the eyes should be

Status: Accepted (2026-12-31). Adds to ADR 0064. The product owner asked for a left eye and a right eye graph, alone and together in two colors, and for the places where the eyes should be, so that the two can be compared.

## Decision

- **Each eye is read, checked with the dots and drawn on its own.** The left eye is blue and the right eye red, as is usual in eye movement recordings. The viewer picks both, left or right. An eye that could not follow the dots gets no line, and the page says so.
- **Where the eyes should be is drawn in the same chart, in ink:**
  - *Crowded Sky and Star Route*: every thing to find, at its place, until it is found; the other things as thin lines. In the quick rounds of Crowded Sky, the one satellite the sign asks for.
  - *Signal Keeper, Rider on a Storm*: the star or object that is there. *Right on Time, Rider*: the line, as before.
  - *Crowded Sky, Star Route, Signal Keeper*: every tap on a thing, because the eyes go to a thing shortly before the finger does.
  - Rock or Rocket and Switch Station have nothing far enough from the middle (ADR 0062), so nothing changes there.
- **The comparison is a distance**, in percent of the screen's width: to the line, to each single thing while it was there, and to each tapped thing in the 0.4 s before the tap. Beside it stands what eyes that never left the middle would get, because a small distance alone can come from things near the middle.
- **The heat map gets a strip for each eye and one for where the eyes should have been.** In a game with nothing but a line, it now counts only the time of the line, so that the strips cover the same time.
- **Stored packed.** The database takes 64 KB for the eye numbers, and a plain list for each eye would pass that in a long game: one number holds both eyes for two moments. The largest settings with the worst values come to 51 KB.

## Limits

- Only left and right, as before. A place on the screen is compared by its side-to-side position, never its height.
- **The face reader pulls the two eyes together.** With a drawn face that moved one eye only, the other one appeared to move about a quarter to a third as much. The page says that a real difference can be larger than shown. The difference between the eyes is not a measure of anything clinical.
- A search has many things to find at once, so between taps nobody can say which one the eyes should be on. Only the taps are compared.
- Results from before this show one line for both eyes and no things of a search. The camera consent for patients has to name that each eye is recorded (ADR 0064).
