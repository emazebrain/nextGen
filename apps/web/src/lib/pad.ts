/** The app's own big buttons during a session answer to A on a controller, so nobody has to put it down (ADR 0075). */
import { useEffect, useRef } from "react";
import { PadReader, type PadButton } from "@emb/game-sdk/pad";

/** A press that ended the game before must not answer the screen that has just come up. */
const SETTLE_MS = 500;

export function usePad(onPress: Partial<Record<PadButton, () => void>>): void {
  const latest = useRef(onPress);
  latest.current = onPress;
  useEffect(() => {
    const pad = new PadReader(navigator), from = performance.now();
    let raf = 0;
    const look = () => {
      const fresh = pad.poll();
      if (performance.now() - from > SETTLE_MS) for (const b of fresh) latest.current[b]?.();
      raf = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(raf);
  }, []);
}
