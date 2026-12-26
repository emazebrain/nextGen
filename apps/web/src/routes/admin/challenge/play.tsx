/**
 * Playing a set (ADR 0047), full screen: the camera and its dot test when the eyes are measured, then the set's games
 * one after the other. The camera belongs to this page, never to a game: the game says what was on its screen and
 * when, and the two are put together here, on this device (ADR 0048).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Alert, Button, Card, MazeLoader } from "@emb/ui";
import { isChallengeGame } from "@emb/challenge";
import { CALM_PARAM, SETTINGS_PARAM } from "@emb/game-rider-on-a-storm/manifest";
import type { ScreenLog } from "@emb/game-rider-on-a-storm/report";
import { riderSettings, sessionSeconds } from "@emb/game-rider-on-a-storm/settings";
import type { ResultEnvelope } from "@emb/game-runtime/protocol";
import { useChallengeSet, useSendResult, type ChallengeSet, type NewResult } from "../../../api/challenge.ts";
import { ClockMatch, DOTS, DOT_MS, DOT_SETTLE_MS, calibrate, readRide, type Calibration, type EyeSample, type EyeSummary } from "../../../challenge/eye/analysis.ts";
import { CameraError, openEyeCamera, type CameraProblem, type EyeCamera } from "../../../challenge/eye/reader.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { GameFrame } from "../../../games/GameFrame.tsx";
import { launchParams, localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { uuidv7 } from "../../../lib/ids.ts";
import { noteActivity } from "../../../lib/idle.ts";
import { useTitle } from "../../../lib/title.ts";
import { enterFullscreen, exitFullscreen } from "../../../session/fullscreen.ts";
import { LoadError } from "../../shared.tsx";

export function ChallengePlayPage() {
  const t = useT();
  const { id = "" } = useParams();
  const q = useChallengeSet(id);
  const navigate = useNavigate();
  useTitle(t("challenge.title"));
  const finished = q.data?.set.finished_at != null;
  // The set finishes either while this page is open, which is said on the next page, or it was finished before.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (q.data && !finished) wasOpen.current = true;
    if (finished) navigate(`/admin/challenge/sets/${id}`, { replace: true, state: wasOpen.current ? { flash: { tone: "success", text: t("challenge.saved") } } : null });
  }, [q.data, finished, id, navigate, t]);
  useEffect(() => () => void exitFullscreen(), []);
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const set = q.data.set, next = set.games.find((g) => !set.results.some((r) => r.game_id === g && r.status === "completed"));
  if (finished || !next || !isChallengeGame(next)) return <MazeLoader label={t("common.loading")} />;
  return <PlayGame key={next} set={set} gameId={next} />;
}

type Stage = "camera" | "dots" | "retry" | "game" | "saving" | "failed" | "error";

function PlayGame({ set, gameId }: { set: ChallengeSet; gameId: keyof typeof CHALLENGE_ENTRIES }) {
  const t = useT();
  const { locale } = usePrefs();
  const navigate = useNavigate();
  const [q] = useSearchParams();
  const wantsEyes = q.get("eyes") === "1", calm = q.get("calm") === "1";
  const entry = CHALLENGE_ENTRIES[gameId], name = localText(entry.manifest.name, locale);
  const [stage, setStage] = useState<Stage>(wantsEyes ? "camera" : "game");
  const [sessionId] = useState(uuidv7);
  const send = useSendResult();
  const pending = useRef<NewResult | null>(null);

  const video = useRef<HTMLVideoElement>(null);
  const camera = useRef<EyeCamera | null>(null);
  const cal = useRef<Calibration | null>(null);
  const clock = useRef(new ClockMatch());
  const stopCamera = useCallback(() => {
    camera.current?.stop();
    camera.current = null;
  }, []);
  useEffect(() => stopCamera, [stopCamera]);

  const [params] = useState(() => {
    const settings = riderSettings(set.rules[gameId]?.body);
    return launchParams({
      session_mode: "timed", duration_s: sessionSeconds(settings), lives: 1, hemisphere: "left", timer_position: "left", practice: "on", lang: locale,
      [SETTINGS_PARAM]: settings, [CALM_PARAM]: calm,
    });
  });

  /** Leaving in the middle: the set stays unfinished and nothing is charged. */
  const leave = () => navigate("/admin/challenge", { state: { flash: { tone: "info", text: t("challenge.left") } } });

  const save = () => {
    if (!pending.current) return;
    setStage("saving");
    send.mutate(pending.current, {
      onSuccess: (r) => {
        // The page above loads the set again, and shows the next game or goes to the results.
        if (!r.set_finished && pending.current?.status === "aborted") leave();
      },
      onError: () => setStage("failed"),
    });
  };

  useEffect(() => camera.current?.pace(stage === "game" ? "ride" : "check"), [stage]);

  const ended = useRef<ResultEnvelope | null>(null);
  const onEnded = (e: ResultEnvelope) => {
    ended.current = e;
    let eye: EyeSummary | null = null;
    const log = e.metrics.screen as ScreenLog | undefined, shift = clock.current.shift;
    if (wantsEyes && camera.current && log && shift !== null) eye = readRide(cal.current, camera.current.samples, log, shift);
    stopCamera();
    const { screen: _screen, ...metrics } = e.metrics;
    pending.current = { session_id: sessionId, set_id: set.id, game_id: gameId, game_version: e.game_version, status: e.status === "abandoned" ? "aborted" : "completed", metrics, eye };
  };

  // A result that has not reached the server is not lost without a warning.
  useEffect(() => {
    if (stage !== "saving" && stage !== "failed") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [stage]);

  return (
    <div className="playscreen chal-play">
      {/* The picture is only ever shown here and never kept. It stays in the page, unseen, while the ride is on:
          some browsers stop a camera whose picture is not in the page. */}
      {wantsEyes && <video ref={video} className={stage === "camera" ? "chal-play__video" : "chal-play__video is-hidden"} muted playsInline aria-hidden="true" />}
      {stage === "camera" && <CameraStage video={video} camera={camera} onReady={() => setStage("dots")} onWithout={() => (stopCamera(), setStage("game"))} onLeave={leave} />}
      {stage === "dots" && (
        <DotStage
          camera={camera}
          onDone={(c) => {
            cal.current = c;
            setStage(c.ok ? "game" : "retry");
          }}
        />
      )}
      {stage === "retry" && (
        <Panel title={t("challenge.eyes.retryTitle")}>
          <p>{t(cal.current?.reason === "face" ? "challenge.eyes.retryFace" : cal.current?.reason === "slow" ? "challenge.eyes.reason.few_pictures" : "challenge.eyes.retrySpread")}</p>
          <div className="pform__actions">
            <Button variant="secondary" onClick={() => setStage("game")}>
              {t("challenge.eyes.rideAnyway")}
            </Button>
            <Button onClick={() => setStage("dots")}>{t("challenge.eyes.again")}</Button>
          </div>
        </Panel>
      )}
      {stage === "game" && (
        <GameFrame
          game={entry}
          sessionId={sessionId}
          params={params}
          demo={false}
          title={t("preview.frameTitle", { name })}
          loadingLabel={t("common.loading")}
          onHeartbeat={(m) => {
            clock.current.add(performance.now(), m.clock);
            noteActivity();
          }}
          onEnded={onEnded}
          onClosed={() => (ended.current ? save() : leave())}
          onError={(message) => {
            console.warn("Game frame error:", message); // no patient data: messages come from the game code
            stopCamera();
            setStage("error");
          }}
        />
      )}
      {stage === "saving" && <MazeLoader label={t("challenge.saving")} />}
      {stage === "failed" && (
        <Panel title={t("challenge.notSaved")}>
          <Alert tone="danger">{t("challenge.notSavedText")}</Alert>
          <div className="pform__actions">
            <Button onClick={save}>{t("common.retry")}</Button>
          </div>
        </Panel>
      )}
      {stage === "error" && (
        <Panel title={t("preview.error")}>
          <div className="pform__actions">
            <Button onClick={leave}>{t("common.back")}</Button>
          </div>
        </Panel>
      )}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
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
function CameraStage({ video, camera, onReady, onWithout, onLeave }: { video: React.RefObject<HTMLVideoElement | null>; camera: React.RefObject<EyeCamera | null>; onReady: () => void; onWithout: () => void; onLeave: () => void }) {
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
function DotStage({ camera, onDone }: { camera: React.RefObject<EyeCamera | null>; onDone: (c: Calibration) => void }) {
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
