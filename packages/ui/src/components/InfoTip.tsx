/**
 * An explanation that opens beside a label: on hover with a mouse, and on a press with a finger, a pen or the keyboard.
 * A press keeps it open until the next press anywhere, Escape, or moving on with Tab. It is drawn above the page, so a
 * card or a scrolling column never cuts it off.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import { cx } from "./primitives.tsx";

const WIDTH = 360, EDGE = 8, GAP = 8;
const HOVER_IN_MS = 150, HOVER_OUT_MS = 200;
/** Closes the one that is open: there is never more than one. */
let closeOpen: (() => void) | null = null;

export function InfoTip({ label, children }: { /** What a screen reader calls the button, e.g. "About: Game length". */ label: string; children: ReactNode }) {
  const [open, setOpen] = useState<false | "hover" | "pressed">(false);
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const id = useId();
  const after = (ms: number, f: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(f, ms);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const leave = (e: PointerEvent) => {
    if (e.pointerType === "mouse") after(HOVER_OUT_MS, () => setOpen((o) => (o === "hover" ? false : o)));
  };

  const shown = open !== false;
  useLayoutEffect(() => {
    if (!shown) return;
    const close = () => setOpen(false);
    closeOpen?.();
    closeOpen = close;
    /** Under the button, or above it where there is more room. Places on the screen are physical, so this works in both directions. */
    const place = () => {
      const b = button.current, p = panel.current;
      if (!b || !p) return;
      const r = b.getBoundingClientRect(), wide = document.documentElement.clientWidth, high = window.innerHeight;
      if (r.bottom < 0 || r.top > high) return close();
      const width = Math.min(WIDTH, wide - 2 * EDGE), below = high - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE;
      p.style.width = `${width}px`;
      p.style.maxHeight = "none";
      const under = p.offsetHeight <= below || below >= above;
      const start = document.documentElement.dir === "rtl" ? r.right - width + 12 : r.left - 12;
      p.style.maxHeight = `${Math.max(80, under ? below : above)}px`;
      p.style.left = `${Math.min(Math.max(EDGE, start), wide - width - EDGE)}px`;
      p.style.top = `${under ? r.bottom + GAP : Math.max(EDGE, r.top - GAP - p.offsetHeight)}px`;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Only the explanation closes, not the dialog it may be in.
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    const press = (e: Event) => {
      const at = e.target as Node;
      if (!button.current?.contains(at) && !panel.current?.contains(at)) close();
    };
    const scroll = (e: Event) => {
      if (!(e.target instanceof Node && panel.current?.contains(e.target))) place();
    };
    place();
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", press, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", place);
    return () => {
      if (closeOpen === close) closeOpen = null;
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", press, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", place);
    };
  }, [shown]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={cx("emb-tip", shown && "is-open")}
        aria-label={label}
        aria-expanded={shown}
        aria-describedby={shown ? id : undefined}
        onClick={() => {
          clearTimeout(timer.current);
          setOpen((o) => (o === "pressed" ? false : "pressed"));
        }}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") after(HOVER_IN_MS, () => setOpen((o) => o || "hover"));
        }}
        onPointerLeave={leave}
        onBlur={(e) => {
          if (e.relatedTarget && !panel.current?.contains(e.relatedTarget)) setOpen(false);
        }}
      >
        <Info size={18} aria-hidden="true" />
      </button>
      {shown &&
        createPortal(
          <div ref={panel} id={id} role="tooltip" className="emb-tip__panel" onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={leave}>
            {children}
          </div>,
          // An open dialog lies above everything else on the page, so the explanation has to be in it.
          button.current?.closest("dialog") ?? document.body,
        )}
    </>
  );
}
