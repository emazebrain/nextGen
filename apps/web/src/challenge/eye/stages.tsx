/** The steps before a game that measures the eyes (ADR 0048): the camera, the dot test, and another try when it went wrong. */
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card } from "@emb/ui";
import { useT, type MessageId } from "../../i18n/index.tsx";
import { enterFullscreen } from "../../session/fullscreen.ts";
import { DOTS, DOT_MS, DOT_SETTLE_MS, calibrate, type Calibration, type EyeSample } from "./analysis.ts";
import { CameraError, openEyeCamera, type CameraProblem, type EyeCamera } from "./reader.ts";

export function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main id="main" className="chal-play__panel">
      <Card>
        <div className="handoff__form">
          <h1 className="app-cardtitle">{title}</h1>
          {children}
        </div>
      </Card>
    </main>
  );
}

/** Turns the camera on, and waits until both eyes are found. */
export function CameraStage({ video, camera, onReady, onWithout, onLeave }: { video: React.RefObject<HTMLVideoElement | null>; camera: React.RefObject<EyeCamera | null>; onReady: () => void; onWithout: () => void; onLeave: () => void }) {
  const t = useT();
  const [state, setState] = useState<"starting" | "looking" | "found" | CameraProblem>("starting");
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let on = true, poll = 0;
    setState("starting");
    camera.current?.stop();
    camera.current = null;
    openEyeCamera(video.current!)
      .then((c) => {
        if (!on) return c.stop();
        camera.current = c;
        setState("looking");
        poll = window.setInterval(() => {
          const last = c.samples.slice(-15);
          setState(last.length === 15 && last.filter((s) => s.face).length >= 13 ? "found" : "looking");
        }, 250);
      })
      .catch((e: unknown) => on && setState(e instanceof CameraError ? e.problem : "failed"));
    return () => {
      on = false;
      window.clearInterval(poll);
    };
  }, [tries, camera, video]);
  const working = state === "starting" || state === "looking" || state === "found";
  return (
    <Panel title={t("challenge.eyes.title")}>
      <p>{t("challenge.eyes.privacy")}</p>
      {working ? (
        <p role="status">
          <strong>{t(`challenge.eyes.${state}` as MessageId)}</strong>
        </p>
      ) : (
        <Alert tone="warning">{t(`challenge.eyes.problem.${state}` as MessageId)}</Alert>
      )}
      <p className="app-muted">{t("challenge.eyes.next")}</p>
      <div className="pform__actions">
        <Button variant="ghost" onClick={onLeave}>
          {t("common.back")}
        </Button>
        <Button variant="secondary" onClick={() => (void enterFullscreen(), onWithout())}>
          {t("challenge.eyes.without")}
        </Button>
        {working ? (
          <Button disabled={state !== "found"} onClick={() => (void enterFullscreen(), onReady())}>
            {t("challenge.eyes.start")}
          </Button>
        ) : (
          <Button onClick={() => setTries(tries + 1)}>{t("common.retry")}</Button>
        )}
      </div>
    </Panel>
  );
}

/** The dot that jumps to known places. The page is empty apart from it, so nothing else draws the eyes. */
export function DotStage({ camera, onDone }: { camera: React.RefObject<EyeCamera | null>; onDone: (c: Calibration) => void }) {
  const t = useT();
  const [at, setAt] = useState(-1);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const from = performance.now() + 1800; // time to read the line and for full screen to settle
    camera.current?.clear();
    let raf = 0, shown = -1;
    const began: number[] = [];
    const tick = () => {
      const now = performance.now(), i = Math.floor((now - from) / DOT_MS);
      if (i >= DOTS.length) {
        const all: readonly EyeSample[] = camera.current?.samples ?? [];
        const dots = DOTS.map((x, k) => ({ x, samples: all.filter((s) => s.t >= began[k]! + DOT_SETTLE_MS && s.t < (began[k + 1] ?? now)) }));
        return done.current(calibrate(dots));
      }
      if (i > shown) {
        // A frame that came late skips nothing: every dot has a start of its own.
        for (let k = Math.max(shown, -1) + 1; k <= i; k++) began[k] = now;
        shown = i;
        setAt(i);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [camera]);
  return (
    <main id="main" className="chal-dots">
      <h1 className={at < 0 ? "chal-dots__say" : "emb-vh"}>{t("challenge.eyes.dot")}</h1>
      {/* A physical place on the screen, the same in every language. */}
      {at >= 0 && <span key={at} className="chal-dots__dot" style={{ transform: `translate(calc(${DOTS[at]! * 100}vw - 50%), -50%)` }} />}
    </main>
  );
}

/** The dots could not be followed well enough. */
export function RetryStage({ cal, onAnyway, onAgain }: { cal: Calibration | null; onAnyway: () => void; onAgain: () => void }) {
  const t = useT();
  return (
    <Panel title={t("challenge.eyes.retryTitle")}>
      <p>{t(cal?.reason === "face" ? "challenge.eyes.retryFace" : cal?.reason === "slow" ? "challenge.eyes.reason.few_pictures" : "challenge.eyes.retrySpread")}</p>
      <div className="pform__actions">
        <Button variant="secondary" onClick={onAnyway}>
          {t("challenge.eyes.rideAnyway")}
        </Button>
        <Button onClick={onAgain}>{t("challenge.eyes.again")}</Button>
      </div>
    </Panel>
  );
}
