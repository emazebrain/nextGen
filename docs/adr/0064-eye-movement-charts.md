# ADR 0064 — Eye movement charts

Status: Accepted (2026-12-30). The product owner asked for eye movement to be shown graphically on the results page, in a standard way.

## Context

Eye tracking has a few usual pictures ([Blascheck et al., State of the Art of Visualization for Eye Tracking Data](https://www.visus.uni-stuttgart.de/documentcenter/forschung/Publikationen_Zusatzmaterialien/VisSTAR/State-of-the-Art_of_Visualization_for_Eye_Tracking_Data.pdf)): the position over time, the heat map, and the scan path, which joins the places looked at over a picture of the screen. The last one, and a heat map with height, need up and down. The camera measures only left and right (ADR 0048).

## Decision

- **Three charts, in the box of the eye movement:**
  1. **Eye position over time**, with the objects, the line or the searches that were on the screen drawn in the same place. Right is up, as in the usual recordings. 30 seconds at a time.
  2. **A heat map across the screen**, as 21 upright strips over its full height, so that one is the middle. In games with a search only the search counts. The game before stands under it on the same scale.
  3. **Facing the screen over time**, for every game.
- **No scan path and no heat map with height.** They would show a height that nobody measured.
- **A gap is a gap.** Where the eyes could not be read the line stops. A moment that only had no picture between two that were read takes the place halfway.
- **No left and right** when the dot check failed or was too rough, or where nothing on the screen says where to look (ADR 0062). Those results show only the third chart, and say why.
- **Each result now also keeps the places the charts are drawn from**: at most 3,000 moments of a tenth of a second or longer, as whole percents of the screen's width, and what was on the screen then. Times are play time, without pauses. The numbers stay in the same field, with the same access as before, and under the 48 KB the server takes. No picture is kept, and none can be made from them.
- **Every chart is also a table**, works by keyboard and touch, and keeps left on the left in Hebrew.

## Consequences

- Results from before this have no charts, and say so.
- This is a more detailed record of a person than the totals before. The camera consent for patients has to name it.
- Seeing up and down would need a dot check with height, and ordinary cameras tell height less well than side.
- The charts show; they do not conclude. The box stays marked as experimental.
