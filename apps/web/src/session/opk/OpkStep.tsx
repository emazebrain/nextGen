/**
 * An OPK step in a session (OPK design 2026-12-15; ADR 0044): the moving objects fill the screen for the step's
 * length, then Continue appears. A Stop button is always on the screen; stopping records the step as not finished.
 * If the device asks for less motion, nothing moves until Start is pressed. The play is reported once, with the
 * seconds actually shown.
 */
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Play, Square } from "lucide-react";
import type { LaunchOpkStep, OpkViewInput } from "@emb/contracts";
import { fixationSize, parseObject, type Direction, type OpkObject } from "@emb/opk";
import { Alert, Button } from "@emb/ui";
import { useT } from "../../i18n/index.tsx";
import { uuidv7 } from "../../lib/ids.ts";
import { usePad } from "../../lib/pad.ts";
import { noteActivity } from "../../lib/idle.ts";
import { enterFullscreen } from "../fullscreen.ts";
import { loadPictures } from "./pictures.ts";
import { OpkRenderer, paletteFor, type OpkScene } from "./render.ts";
import targetUrl from "./fixation-target.png";
import smileyUrl from "./fixation-smiley.png";

const FADE_S = 1;

/** A launch step as the renderer takes it. */
export const sceneOf = (o: LaunchOpkStep["opk"]): OpkScene => ({
  object: o.object as OpkObject,
  monochrome: o.monochrome,
  bg_temperature: o.bg_temperature,
  bg_type: o.bg_type,
  objects_across: o.objects_across,
  directions: o.directions as Direction[],
  hz: o.hz,
  duration_s: o.duration_s,
});

/** The fixation object for a side: a 2D target on the left, a 3D smiley on the right (the product owner's table). */
export const fixationImage = (side: "left" | "right"): string => (side === "left" ? targetUrl : smileyUrl);

/**
 * The round part of each picture, as shares of the picture's side: its diameter and its centre. The target's dart
 * sticks out of its rings, so the picture is larger than the rings and the bullseye is not in its middle.
 */
const FIXATION_ROUND = {
  left: { diameter: 931.8 / 1024, x: 466.4 / 1024, y: 556.7 / 1024 },
  right: { diameter: 1, x: 0.5, y: 0.5 },
} as const;

/**
 * How to place the picture so that its round part has the given diameter and its centre is exactly the screen's
 * centre (the product owner's choice, 2026-12-23): the picture's side, and how far to move it from the middle.
 */
export function fixationBox(side: "left" | "right", diameter: number): { size: number; dx: number; dy: number } {
  const round = FIXATION_ROUND[side];
  const size = diameter / round.diameter;
  return { size, dx: (0.5 - round.x) * size, dy: (0.5 - round.y) * size };
}

/**
 * The moving picture alone, on a canvas that fills its box: used by the session player, the library's preview and
 * the builder's thumbnails. `playing: false` holds one still frame. `onTime` hears the seconds shown so far.
 */
export function OpkCanvas({ scene, lang, playing, fixation, onTime, label }: { scene: OpkScene; lang: string; playing: boolean; fixation?: "left" | "right" | null; onTime?: (seconds: number) => void; label?: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const renderer = useRef<OpkRenderer | null>(null);
  const elapsed = useRef(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  const key = JSON.stringify(scene);

  // The renderer, rebuilt when the scene changes; pictures are loaded first when the objects are pictures.
  useEffect(() => {
    let live = true;
    const kind = parseObject(scene.object);
    const start = (pictures: HTMLImageElement[]) => {
      if (!live || !canvas.current) return;
      try {
        renderer.current = new OpkRenderer(canvas.current, scene, pictures);
        renderer.current.draw(elapsed.current);
      } catch {
        // No canvas on this device: the step still runs its time and can be stopped; nothing is drawn.
        renderer.current = null;
      }
    };
    if (kind.kind === "pictures") void loadPictures(kind.category, lang).then(start);
    else start([]);
    return () => {
      live = false;
      renderer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lang]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
      renderer.current?.resize();
      renderer.current?.draw(elapsed.current);
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  // The clock: seconds add up only while it plays and frames are drawn, so a hidden tab shows nothing and counts nothing.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      elapsed.current = Math.min(scene.duration_s, elapsed.current + dt);
      const t = elapsed.current;
      try {
        renderer.current?.draw(t);
      } catch {
        // A frame that fails must not stop the next one.
      }
      if (canvas.current) canvas.current.style.opacity = String(Math.max(0, Math.min(1, t / FADE_S, (scene.duration_s - t) / FADE_S)));
      onTimeRef.current?.(t);
      if (t < scene.duration_s) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, scene.duration_s, key]);

  const mark = fixation && size.w > 0 ? fixationBox(fixation, fixationSize(fixation, size.w, size.h)) : null;
  return (
    <div ref={box} className="opk" style={{ background: paletteFor(scene).light }}>
      <canvas ref={canvas} className={`opk__canvas${scene.monochrome ? " opk__canvas--mono" : ""}`} role="img" aria-label={label} />
      {fixation && mark && (
        <img className="opk__fixation" src={fixationImage(fixation)} alt="" style={{ inlineSize: mark.size, blockSize: mark.size, transform: `translate(${mark.dx}px, ${mark.dy}px)` }} />
      )}
    </div>
  );
}

export function OpkStep({
  step,
  plannedSessionId,
  lang,
  onDone,
  finishRef,
  paused = false,
}: {
  step: LaunchOpkStep;
  plannedSessionId: string;
  lang: string;
  /** Called once: with the play as it was (finished or stopped). */
  onDone: (view: OpkViewInput) => void;
  /** The therapist's controls stop the step through this (skip, end session). */
  finishRef?: MutableRefObject<(() => void) | null>;
  /** The therapist's controls are open: nothing moves and no time counts. */
  paused?: boolean;
}) {
  const t = useT();
  const scene = sceneOf(step.opk);
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [phase, setPhase] = useState<"ready" | "running" | "ended">(calm ? "ready" : "running");
  const seconds = useRef(0);
  const startedAt = useRef<string | null>(calm ? null : new Date().toISOString());
  const reported = useRef(false);

  const finish = (completed: boolean) => {
    if (reported.current) return;
    reported.current = true;
    const ended = new Date().toISOString();
    onDone({
      client_view_id: uuidv7(),
      planned_session_id: plannedSessionId,
      assignment_step_id: step.assignment_step_id,
      started_at: startedAt.current ?? ended,
      ended_at: ended,
      watched_s: Math.min(600, Math.max(0, Math.round(seconds.current))),
      completed,
    });
  };
  if (finishRef) finishRef.current = () => finish(false);
  const begin = () => {
    startedAt.current = new Date().toISOString();
    setPhase("running");
  };
  // A controller: A starts and goes on. Stopping early stays with the mouse and the finger.
  usePad({ a: () => !paused && (phase === "ready" ? begin() : phase === "ended" && finish(true)) });

  // Watching counts as using the app: the idle sign-out must not end a step that is playing.
  useEffect(() => {
    if (phase !== "running") return;
    const id = setInterval(noteActivity, 10_000);
    return () => clearInterval(id);
  }, [phase]);

  return (
    <div className="videostep opkstep" onPointerDownCapture={() => void enterFullscreen()}>
      <OpkCanvas
        scene={scene}
        lang={lang}
        playing={phase === "running" && !paused}
        fixation={step.opk.fixation && phase !== "ended" ? step.opk.side : null}
        label={t("opk.playing")}
        onTime={(s) => {
          seconds.current = s;
          if (s >= scene.duration_s) setPhase("ended");
        }}
      />
      {phase === "ready" && (
        <div className="videostep__stage">
          <Alert tone="info">{t("opk.reducedMotion")}</Alert>
        </div>
      )}
      <div className={phase === "running" ? "videostep__actions opkstep__stop" : "videostep__actions"}>
        {phase === "ready" && (
          <Button
            size="lg"
            icon={<Play size={20} aria-hidden="true" />}
            onClick={begin}
          >
            {t("opk.start")}
          </Button>
        )}
        {phase === "ended" ? (
          <Button size="lg" onClick={() => finish(true)} autoFocus>
            {t("common.continue")}
          </Button>
        ) : (
          <Button variant="secondary" icon={<Square size={18} aria-hidden="true" />} onClick={() => finish(false)}>
            {t("opk.stop")}
          </Button>
        )}
      </div>
    </div>
  );
}
