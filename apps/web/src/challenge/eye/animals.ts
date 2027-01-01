/**
 * What the eyes did while an animal ran beside the road (ADR 0072): went to it or not, how soon, and for how long.
 * Pure. The camera tells left from right only, so "to it" means: most of the way from the middle to its side.
 */
import { placesOf, type Trace } from "./trace.ts";

export interface AnimalLook {
  /** Null = the eyes could be read too little of the time. */
  looked: boolean | null;
  /** From the moment it appeared. Null = the eyes never went there. */
  first_ms: number | null;
  /** All the time the eyes were there. */
  on_ms: number;
}
/** The same share of the way as for the objects of the other games. */
const REACH = 0.45;
const MIN_READ = 0.5;
/** One lone moment can be a mistake of the reader. */
const LEAST_MS = 150;
/** Eyes that were already there when the animal came did not go to it. */
const TOO_SOON_MS = 80;

/** One row for every animal, in the order of `starts` (play time in milliseconds). Null = left and right can't be told. */
export function animalLooks(trace: Trace, starts: readonly number[]): Array<AnimalLook | null> | null {
  const eyes = placesOf(trace)?.both;
  if (!eyes) return null;
  return starts.map((start) => {
    // A pause takes an animal out of the log, so each is found by its time and not by its number.
    const item = trace.items.find(([from]) => Math.abs(from - start) < 400);
    if (!item) return null;
    const [from, to, x] = item, step = trace.step_ms, first = Math.ceil(from / step), here = eyes.slice(first, Math.floor(to / step)), read = here.filter((v) => v !== null).length;
    if (!here.length || read / here.length < MIN_READ) return { looked: null, first_ms: null, on_ms: 0 };
    const on = here.map((v) => v !== null && (v - 50) / (x - 50) >= REACH), on_ms = on.filter(Boolean).length * step;
    const went = on.findIndex((v, i) => v && (first + i) * step - from >= TOO_SOON_MS), looked = on_ms >= LEAST_MS && went >= 0;
    return { looked, first_ms: looked ? Math.round((first + went) * step - from) : null, on_ms: looked ? on_ms : 0 };
  });
}
