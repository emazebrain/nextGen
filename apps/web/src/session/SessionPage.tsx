/**
 * Running a session in the clinic (design doc §4.3, §5.6; journey T2).
 *
 * The therapist presses Start, sees what will be played and hands the tablet
 * over. The child plays each game in turn with a short pause between them;
 * therapist controls (skip a game, end the session) sit behind a long press
 * and the device's kid-mode PIN. Every result goes to the outbox first and
 * is sent from there, so nothing is lost if the connection drops. When the
 * child is done, the PIN opens the therapist's summary.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { useIntl } from "react-intl";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CircleCheck, CloudOff, Hand, Lock, Maximize, Minus, Play, RotateCw, SkipForward, Square } from "lucide-react";
import type { LaunchGameStep, LaunchOpkStep, LaunchPackage, LaunchStep, LaunchVideoStep, OfflineBundle, OpkViewInput, SessionPackage, VideoViewInput } from "@emb/contracts";
import type { HostToFrame, LaunchParams, ResultEnvelope } from "@emb/game-runtime/protocol";
import { Alert, Button, Card, Chip, Logo, MazeLoader, TextField } from "@emb/ui";
import { ApiError } from "../api/http.ts";
import { assignmentKey, sessionsKey, useLaunch, useMe } from "../api/queries.ts";
import { usePad } from "../lib/pad.ts";
import { GameFrame } from "../games/GameFrame.tsx";
import { findGame, localText } from "../games/registry.ts";
import { useT, usePrefs, type MessageId } from "../i18n/index.tsx";
import { uuidv7 } from "../lib/ids.ts";
import { noteActivity } from "../lib/idle.ts";
import { firstName, iso } from "../lib/format.ts";
import { useTitle } from "../lib/title.ts";
import { ResultSummary } from "../routes/library.tsx";
import { useParentMe } from "../api/parent.ts";
import { checkPin, hasPin, PIN_PATTERN, setPin } from "./kidmode.ts";
import { enqueueAndSend, enqueueViewAndSend, send, sendView, type SendResult, type ViewSendResult } from "./outbox.ts";
import { VideoStep, viewSummary } from "./VideoStep.tsx";
import { OpkStep } from "./opk/OpkStep.tsx";
import { launchFromPackage, type SessionPoint } from "./package.ts";
import { preflight, type Preflight } from "./preflight.ts";
import { TonePlayer } from "./TonePlayer.ts";
import { canFullscreen, enterFullscreen, exitFullscreen, useFullscreen } from "./fullscreen.ts";
import { MusicPlayer } from "./music/MusicPlayer.ts";
import { pickTune, type Side } from "./music/tunes.ts";
import { useOptionalDevice } from "../device/session.tsx";
import { hasVideo } from "../device/content.ts";
import { markSessionDone } from "../device/bundle.ts";
import { setSessionRunning } from "../device/update.ts";
import type { OpenSpace } from "../device/spaces.ts";

const BETWEEN_GAMES_S = 5;
const LONG_PRESS_MS = 1500;

type Phase =
  | { k: "handoff" }
  | { k: "play"; i: number }
  | { k: "between"; i: number }
  | { k: "finished" }
  | { k: "summary" };

type Played =
  | { kind: "game"; id: string; step: LaunchGameStep; envelope: ResultEnvelope; send: SendResult | { state: "sending" } }
  | { kind: "video"; id: string; step: LaunchVideoStep; view: VideoViewInput; send: ViewSendResult | { state: "sending" } }
  | { kind: "opk"; id: string; step: LaunchOpkStep; view: OpkViewInput; send: ViewSendResult | { state: "sending" } };

/** A session started from the device's package (no connection): the package, what to launch, and the pre-flight. */
interface OfflineStart {
  source: SessionPackage;
  space: OpenSpace;
  check: Preflight;
  history: Record<string, SessionPoint[]>;
}

export function SessionPage() {
  // Whatever happened on this screen, leaving it leaves full screen.
  useEffect(() => () => void exitFullscreen(), []);
  const t = useT();
  const { plannedSessionId = "" } = useParams();
  const location = useLocation();
  const launch = useLaunch();
  const device = useOptionalDevice();
  const started = useRef(false);
  const [offline, setOffline] = useState<OfflineStart | null>(null);
  const [withoutMissing, setWithoutMissing] = useState(false);
  useTitle(t("run.title"));

  // Parent portal flow: launch data arrives in route state (already launched via parent API)
  const parentLaunch = (location.state as { launch?: LaunchPackage; fromParent?: boolean } | null)?.launch ?? null;
  const isFromParent = !!(location.state as { fromParent?: boolean } | null)?.fromParent;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // If we already have the launch package from the parent portal, skip the therapist launch call
    if (parentLaunch) return;
    launch.mutate(plannedSessionId, {
      // No connection: start from the package this device keeps for the session (offline devices spec §7.4).
      onError: (e) => {
        const space = device?.space;
        if (!(e instanceof ApiError && e.status === 0) || !space) return;
        void (async () => {
          const b = await space.read<OfflineBundle>("bundle");
          const source = b?.packages.find((p) => p.planned_session_id === plannedSessionId);
          if (!source) return;
          const history: Record<string, SessionPoint[]> = {};
          for (const st of source.steps) if (st.kind === "game") history[st.assignment_step_id] = (await space.read<SessionPoint[]>(`local_history:${st.assignment_step_id}`)) ?? [];
          // We are here because /launch just failed for lack of a network: whatever navigator.onLine says, plan for none.
          const check = await preflight(source, { online: false, hasVideo });
          setOffline({ source, space, check, history });
        })();
      },
    });
  }, [plannedSessionId, launch, device]);

  // Decided once per start: a fresh seed and the device's difficulty choice must not change on a re-render.
  const offlinePkg = useMemo(() => {
    if (!offline || (!offline.check.ok && !withoutMissing)) return null;
    const missing = new Set(offline.check.ok ? [] : offline.check.missing.map((m) => m.ordinal));
    const source = { ...offline.source, steps: offline.source.steps.filter((st) => !missing.has(st.ordinal)) };
    return launchFromPackage(source, (asid) => offline.history[asid] ?? [], () => Math.floor(Math.random() * 2 ** 31));
  }, [offline, withoutMissing]);

  if (offline) {
    if (!offline.check.ok && !withoutMissing) {
      return <PreflightMissing missing={offline.check.missing} expired={!!offline.check.expired} onStartWithout={() => setWithoutMissing(true)} />;
    }
    if (offlinePkg) return <Runner pkg={offlinePkg} space={offline.space} />;
  }
  if (launch.isError && launch.error instanceof ApiError && launch.error.status === 0 && device?.space) {
    return <MazeLoader label={t("common.loading")} />;
  }
  if (launch.isError) {
    const code = launch.error instanceof ApiError ? launch.error.code : "unknown";
    const known = ["consent_required", "session_closed", "protocol_not_active", "not_found", "forbidden", "therapists_only", "home_only", "clinic_paused"];
    return (
      <Shell>
        <Card>
          <div className="handoff__form">
            <Alert tone="warning">{t(`run.error.${known.includes(code) ? code : "unknown"}` as MessageId)}</Alert>
            <div className="pform__actions">
              <Link to="/today" className="emb-btn emb-btn--secondary">
                {t("run.backToday")}
              </Link>
            </div>
          </div>
        </Card>
      </Shell>
    );
  }
  // Parent portal flow: use the pre-launched package
  if (parentLaunch) return <Runner pkg={parentLaunch} fromParent />;
  if (!launch.data) return <MazeLoader label={t("common.loading")} />;
  return <Runner pkg={launch.data} />;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="handoff">
      <div className="handoff__top">
        <Logo />
      </div>
      <main id="main" className="handoff__main">
        {children}
      </main>
    </div>
  );
}

function PreflightMissing({ missing, expired, onStartWithout }: { missing: Array<{ ordinal: number; title: string }>; expired: boolean; onStartWithout: () => void }) {
  const t = useT();
  return (
    <Shell>
      <Card>
        <div className="handoff__form">
          {expired && <Alert tone="warning">{t("run.preflight.expired")}</Alert>}
          {missing.length > 0 && (
            <>
              <Alert tone="warning">{t("run.preflight.missing", { count: missing.length })}</Alert>
              <ul className="run-games">
                {missing.map((m) => (
                  <li key={m.ordinal}>▶ {m.title}</li>
                ))}
              </ul>
            </>
          )}
          <div className="pform__actions">
            <Link to="/today" className="emb-btn emb-btn--secondary">
              {t("run.preflight.wait")}
            </Link>
            <Button onClick={onStartWithout}>{t(missing.length ? "run.preflight.startWithout" : "run.preflight.startAnyway")}</Button>
          </div>
        </div>
      </Card>
    </Shell>
  );
}

const sideOf = (h: unknown): Side | null => (h === "left" || h === "right" ? h : null);

/**
 * In the clinic the adult controls (skip, end, the summary) sit behind the device PIN, because the child holds the
 * therapist's tablet. At home the device is the family's own: a guardian is not asked for a PIN anywhere.
 */
const PinGate = createContext(true);

function Runner({ pkg, space = null, fromParent = false }: { pkg: LaunchPackage; space?: OpenSpace | null; fromParent?: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const { locale } = usePrefs();
  const backUrl = fromParent ? "/parent" : `/patients/${pkg.patient.id}`;
  const queue = pkg.steps.filter((s) => !s.done);
  // At home the guardian already pressed Start in the portal: the first step opens right away, with no hand-off screen.
  const [phase, setPhase] = useState<Phase>(queue.length ? (fromParent ? { k: "play", i: 0 } : { k: "handoff" }) : fromParent ? { k: "finished" } : { k: "summary" });
  const [played, setPlayed] = useState<Played[]>([]);
  // A result couldn't be written to the device: it lives only on this screen until it's sent.
  const [notStored, setNotStored] = useState(false);

  // Session-level tones: start when the session begins, stop when it ends.
  const tonePlayerRef = useRef<TonePlayer | null>(null);
  useEffect(() => {
    if (!pkg.tones) return;
    // Tones play from the moment the session starts (handoff screen shows headphones reminder)
    // until the session ends (finished/summary). They play through all steps and breaks.
    if (phase.k === "play" || phase.k === "between") {
      if (!tonePlayerRef.current) {
        const player = new TonePlayer(pkg.tones);
        tonePlayerRef.current = player;
        player.start(0.3);
      }
    } else if (phase.k === "finished" || phase.k === "summary") {
      tonePlayerRef.current?.stop();
      tonePlayerRef.current = null;
    }
    return () => { /* cleanup on unmount */ };
  }, [phase.k, pkg.tones]);
  // Cleanup on unmount
  useEffect(() => () => { tonePlayerRef.current?.stop(); tonePlayerRef.current = null; }, []);

  // Background music (the child's setting): plays for the whole session — games, the screens between them and
  // videos — for the side chosen on the child (ADR 0039), turned down during a video so the video can be heard.
  // Each session takes the next of the side's tunes.
  const musicRef = useRef<MusicPlayer | null>(null);
  const current = phase.k === "play" ? queue[phase.i] : undefined;
  const childSide = sideOf(pkg.side);
  const onVideo = current?.kind === "video";
  useEffect(() => {
    if (!pkg.music || !childSide) return;
    if (phase.k === "play" || phase.k === "between") {
      const side = childSide;
      musicRef.current ??= new MusicPlayer();
      // Uploaded music for this side (the closest level that has any) replaces the built-in tune.
      const uploaded = (pkg.music_tracks ?? []).filter((x) => x.hemisphere === side);
      const tune = pickTune(side, pkg.seq);
      if (uploaded.length) musicRef.current.playFile(uploaded[pkg.seq % uploaded.length]!, tune);
      else musicRef.current.play(tune);
      musicRef.current.setLevel(onVideo ? 0.35 : 1);
    } else if (phase.k === "finished" || phase.k === "summary") {
      musicRef.current?.stop();
      musicRef.current = null;
    }
  }, [phase.k, pkg.music, pkg.music_tracks, pkg.seq, childSide, onVideo]);
  useEffect(() => () => { musicRef.current?.stop(); musicRef.current = null; }, []);
  // A browser may hold sound back until the page is touched (a session opened by reloading the page, say). The
  // first tap or key then lets the tones and the music through, so they are not silent for the whole session.
  useEffect(() => {
    const wake = () => {
      tonePlayerRef.current?.resume();
      musicRef.current?.resume();
    };
    window.addEventListener("pointerdown", wake, true);
    window.addEventListener("keydown", wake, true);
    return () => {
      window.removeEventListener("pointerdown", wake, true);
      window.removeEventListener("keydown", wake, true);
    };
  }, []);
  const gameName = (id: string) => (findGame(id) ? localText(findGame(id)!.manifest.name, locale) : id);
  const stepName = (s: LaunchStep) => (s.kind === "video" ? s.video.title : s.kind === "opk" ? t("opk.name") : gameName(s.game_id));

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: assignmentKey(pkg.patient.id) });
    void qc.invalidateQueries({ queryKey: sessionsKey(pkg.patient.id) });
    void qc.invalidateQueries({ queryKey: ["progression", pkg.patient.id] });
    void qc.invalidateQueries({ queryKey: ["today"] });
  }, [qc, pkg.patient.id]);
  const settle = (id: string, r: Played["send"]) => setPlayed((p) => p.map((x) => (x.id === id ? ({ ...x, send: r } as Played) : x)));

  // While a session runs, a new app version waits (offline devices spec §7.1).
  useEffect(() => {
    setSessionRunning(true);
    return () => setSessionRunning(false);
  }, []);

  const upload = useCallback(
    (step: LaunchGameStep, envelope: ResultEnvelope) => {
      const id = envelope.session_id;
      setPlayed((p) => [...p, { kind: "game", id, step, envelope, send: { state: "sending" } }]);
      // First to the device, then to the server (sent even if the device copy failed; the summary then says so).
      void enqueueAndSend(step.ticket, envelope).then(({ stored, result }) => {
        if (!stored) setNotStored(true);
        settle(id, result);
        refresh();
      });
      // Played from a package: this result also feeds the device's next difficulty choice for the step.
      if (space && envelope.status !== "abandoned") {
        const key = `local_history:${step.assignment_step_id}`;
        const point: SessionPoint = { accuracy: envelope.std.accuracy, difficulty: Number((envelope.params as { difficulty?: number }).difficulty ?? 0), valid: true };
        void space.read<SessionPoint[]>(key).then((h) => space.write(key, [...(h ?? []), point]));
      }
    },
    [refresh, space],
  );

  const recordView = useCallback(
    (step: LaunchVideoStep | LaunchOpkStep, raw: VideoViewInput | OpkViewInput) => {
      // From a package the step carries its v2 ticket: whoever sends the view later, it's credited correctly.
      const view = step.ticket ? { ...raw, ticket: step.ticket } : raw;
      const id = view.client_view_id;
      setPlayed((p) => [...p, { kind: step.kind, id, step, view, send: { state: "sending" } } as Played]);
      void enqueueViewAndSend(view).then(({ stored, result }) => {
        if (!stored) setNotStored(true);
        settle(id, result);
        refresh();
      });
    },
    [refresh],
  );

  // Played from a package: Today moves on to the next session on this device right away.
  useEffect(() => {
    if (space && (phase.k === "finished" || phase.k === "summary") && played.length) void markSessionDone(space, pkg.planned_session_id);
  }, [space, phase.k, played.length, pkg.planned_session_id]);

  const retry = () => {
    for (const x of played.filter((p) => p.send.state === "waiting")) {
      settle(x.id, { state: "sending" });
      if (x.kind === "game") void send({ ticket: x.step.ticket, envelope: x.envelope }).then((r) => settle(x.id, r));
      else void sendView(x.view).then((r) => settle(x.id, r));
    }
  };

  const next = (i: number) => setPhase(i < queue.length ? { k: "between", i } : { k: "finished" });

  // Full screen from the first step to the last, as with F11: nothing but the activity on the screen. It is asked for
  // from the buttons that start the session and each step (a browser only allows it in answer to a press); here it
  // is asked once more as a step opens, which works when the press was a moment ago (a session started from the
  // home screens) and is quietly refused otherwise. It ends with the session: on the therapist's summary, and when
  // this screen is left.
  const immersive = phase.k === "play" || phase.k === "between" || phase.k === "finished";
  useEffect(() => {
    if (phase.k === "play") void enterFullscreen();
    if (!immersive) void exitFullscreen();
  }, [phase.k, immersive]);
  useEffect(() => () => void exitFullscreen(), []);

  if (phase.k === "handoff") {
    return (
      <Handoff
        pkg={pkg} games={queue.map((s) => (s.kind === "video" ? `▶ ${stepName(s)}` : stepName(s)))}
        opkLeftOut={pkg.opk_left_out ?? 0}
        onStart={() => {
          void enterFullscreen();
          setPhase({ k: "play", i: 0 });
        }}
        backUrl={backUrl}
      />
    );
  }
  if (phase.k === "play") {
    const step = queue[phase.i]!;
    if (step.kind === "video") {
      return (
        <PinGate.Provider value={!fromParent}>
        <VideoPlay
          key={step.assignment_step_id}
          step={step}
          plannedSessionId={pkg.planned_session_id}
          onView={(view) => recordView(step, view)}
          onDone={(how) => (how === "end" ? setPhase({ k: "finished" }) : next(phase.i + 1))}
        />
        </PinGate.Provider>
      );
    }
    if (step.kind === "opk") {
      return (
        <PinGate.Provider value={!fromParent}>
        <OpkPlay
          key={step.assignment_step_id}
          step={step}
          plannedSessionId={pkg.planned_session_id}
          onView={(view) => recordView(step, view)}
          onDone={(how) => (how === "end" ? setPhase({ k: "finished" }) : next(phase.i + 1))}
        />
        </PinGate.Provider>
      );
    }
    return (
      <PinGate.Provider value={!fromParent}>
      <PlayStep
        key={step.assignment_step_id}
        step={step}
        name={gameName(step.game_id)}
        onResult={(env) => upload(step, env)}
        onDone={(how) => (how === "end" ? setPhase({ k: "finished" }) : next(phase.i + 1))}
      />
      </PinGate.Provider>
    );
  }
  if (phase.k === "between") {
    return <Between name={stepName(queue[phase.i]!)} n={phase.i + 1} total={queue.length} onGo={() => setPhase({ k: "play", i: phase.i })} />;
  }
  if (phase.k === "finished" && fromParent) {
    return <FinishedAtHome child={pkg.patient.given_name} sending={played.some((p) => p.send.state === "sending")} backUrl={backUrl} />;
  }
  if (phase.k === "finished") {
    return <Finished child={pkg.patient.given_name} fromParent={fromParent} onUnlock={() => setPhase({ k: "summary" })} />;
  }
  return (
    <>
      {notStored && played.some((p) => p.send.state !== "saved") && (
        <div className="handoff__notstored">
          <Alert tone="danger">{t("run.notStored")}</Alert>
        </div>
      )}
      <Summary pkg={pkg} played={played} stepName={stepName} retry={retry} backUrl={backUrl} fromParent={fromParent} />
    </>
  );
}

// ------------------------------------------------------------------ hand-off

function Handoff({ pkg, games, opkLeftOut, onStart, backUrl }: { pkg: LaunchPackage; games: string[]; opkLeftOut: number; onStart: () => void; backUrl: string }) {
  const t = useT();
  const [pinReady, setPinReady] = useState(hasPin);
  const hasTones = !!pkg.tones;
  return (
    <Shell>
      <Card>
        <div className="handoff__form">
          <p className="app-muted">{t("run.sessionOf", { seq: pkg.seq, total: pkg.total, name: pkg.assignment.name })}</p>
          <h1 className="auth__title">
            {t("run.handoff.title", { name: iso(pkg.patient.given_name) })}
          </h1>
          {pkg.patient.alert && <Alert tone="warning">{pkg.patient.alert}</Alert>}
          {hasTones && <Alert tone="info">{t("run.headphonesRequired")}</Alert>}
          <ol className="run-games">
            {games.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ol>
          {opkLeftOut > 0 && <p className="app-muted">{t("run.opkLeftOut", { n: opkLeftOut, name: iso(pkg.patient.given_name) })}</p>}
          {pinReady ? (
            <>
              <p className="app-muted">{t("run.handoff.body")}</p>
              <div className="pform__actions">
                <Button size="lg" icon={<Play size={20} aria-hidden="true" />} onClick={onStart}>
                  {t("run.start")}
                </Button>
                <Link to={backUrl} className="emb-btn emb-btn--ghost">
                  {t("common.cancel")}
                </Link>
              </div>
            </>
          ) : (
            <>
              <Alert tone="info">{t("kidpin.needed")}</Alert>
              <SetPinForm onSaved={() => setPinReady(true)} />
              <Link to={backUrl} className="emb-btn emb-btn--ghost">
                {t("run.notNow")}
              </Link>
            </>
          )}
        </div>
      </Card>
    </Shell>
  );
}

// ------------------------------------------------------------------ playing

function PlayStep({ step, name, onResult, onDone }: { step: LaunchGameStep; name: string; onResult: (e: ResultEnvelope) => void; onDone: (how: "next" | "end") => void }) {
  const t = useT();
  const [sessionId] = useState(uuidv7);
  const [failed, setFailed] = useState(false);
  const [controls, setControls] = useState<"closed" | "pin" | "menu">("closed");
  const sendRef = useRef<((m: HostToFrame) => void) | null>(null);
  const ending = useRef<"skip" | "end" | null>(null);
  const ended = useRef(false);

  const pinGate = useContext(PinGate);
  const openControls = () => {
    sendRef.current?.({ type: "pause" });
    setControls(pinGate ? "pin" : "menu");
  };
  const closeControls = () => {
    setControls("closed");
    sendRef.current?.({ type: "resume" });
  };
  const stop = (how: "skip" | "end") => {
    setControls("closed");
    if (ended.current) return onDone(how === "end" ? "end" : "next");
    ending.current = how;
    sendRef.current?.({ type: "quit", by: "therapist" }); // the game ends as "abandoned" and still reports its result
  };

  if (failed) {
    return (
      <Shell>
        <Card>
          <div className="handoff__form">
            <Alert tone="danger">{t("run.gameError", { name })}</Alert>
            <div className="pform__actions">
              <Button onClick={() => onDone("next")} icon={<SkipForward size={18} aria-hidden="true" className="emb-flip-rtl" />}>
                {t("run.skip")}
              </Button>
              <Button variant="secondary" onClick={() => onDone("end")}>
                {t("run.end")}
              </Button>
            </div>
          </div>
        </Card>
      </Shell>
    );
  }

  const game = findGame(step.game_id);
  if (!game) {
    return (
      <Shell>
        <Alert tone="danger">{t("run.gameError", { name })}</Alert>
      </Shell>
    );
  }

  return (
    <div className="playscreen">
      <GameFrame
        game={game}
        sessionId={sessionId}
        params={step.params as LaunchParams}
        demo={false}
        title={name}
        loadingLabel={t("common.loading")}
        control={(s) => (sendRef.current = s)}
        onHeartbeat={noteActivity}
        onEnded={(env) => {
          ended.current = true;
          onResult(env);
          if (ending.current) onDone(ending.current === "end" ? "end" : "next");
        }}
        onClosed={() => {
          if (!ending.current) onDone("next");
        }}
        onError={(message) => {
          console.warn("Game frame error:", message); // messages come from game code, never patient data
          setFailed(true);
        }}
      />
      <FullscreenButton />
      <LongPress label={t("run.controls")} onTrigger={openControls} />
      {controls !== "closed" && (
        <div className="run-overlay" role="dialog" aria-modal="true" aria-labelledby="run-controls-title">
          <Card>
            <div className="handoff__form">
              <h2 id="run-controls-title" className="app-cardtitle">
                {t("run.controls")}
              </h2>
              {controls === "pin" ? (
                <CheckPinForm onOk={() => setControls("menu")} onCancel={closeControls} />
              ) : (
                <div className="run-menu">
                  <Button icon={<Play size={18} aria-hidden="true" />} onClick={closeControls}>
                    {t("run.resume")}
                  </Button>
                  <Button variant="secondary" icon={<SkipForward size={18} aria-hidden="true" className="emb-flip-rtl" />} onClick={() => stop("skip")}>
                    {t("run.skip")}
                  </Button>
                  <Button variant="ghost" icon={<Square size={18} aria-hidden="true" />} onClick={() => stop("end")}>
                    {t("run.end")}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/** An OPK step, with the same corner controls as a game (skip and end record it as not finished). */
function OpkPlay({ step, plannedSessionId, onView, onDone }: { step: LaunchOpkStep; plannedSessionId: string; onView: (v: OpkViewInput) => void; onDone: (how: "next" | "end") => void }) {
  const t = useT();
  const { locale } = usePrefs();
  const pinGate = useContext(PinGate);
  const [controls, setControls] = useState<"closed" | "pin" | "menu">("closed");
  const finishRef = useRef<(() => void) | null>(null);
  const how = useRef<"next" | "end">("next");
  const stop = (h: "next" | "end") => {
    setControls("closed");
    how.current = h;
    finishRef.current?.();
  };
  return (
    <div className="playscreen playscreen--video">
      <OpkStep
        step={step}
        plannedSessionId={plannedSessionId}
        lang={locale}
        finishRef={finishRef}
        paused={controls !== "closed"}
        onDone={(view) => {
          onView(view);
          onDone(how.current);
        }}
      />
      <FullscreenButton />
      <LongPress label={t("run.controls")} onTrigger={() => setControls(pinGate ? "pin" : "menu")} />
      {controls !== "closed" && (
        <div className="run-overlay" role="dialog" aria-modal="true" aria-labelledby="run-controls-title">
          <Card>
            <div className="handoff__form">
              <h2 id="run-controls-title" className="app-cardtitle">
                {t("run.controls")}
              </h2>
              {controls === "pin" ? (
                <CheckPinForm onOk={() => setControls("menu")} onCancel={() => setControls("closed")} />
              ) : (
                <div className="run-menu">
                  <Button icon={<Play size={20} aria-hidden="true" />} onClick={() => setControls("closed")}>
                    {t("run.resume")}
                  </Button>
                  <Button variant="secondary" icon={<SkipForward size={18} aria-hidden="true" className="emb-flip-rtl" />} onClick={() => stop("next")}>
                    {t("run.skip")}
                  </Button>
                  <Button variant="ghost" icon={<Square size={18} aria-hidden="true" />} onClick={() => stop("end")}>
                    {t("run.end")}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/** A video between games, with the same corner controls as a game (skip records the view as not completed). */
function VideoPlay({ step, plannedSessionId, onView, onDone }: { step: LaunchVideoStep; plannedSessionId: string; onView: (v: VideoViewInput) => void; onDone: (how: "next" | "end") => void }) {
  const t = useT();
  const pinGate = useContext(PinGate);
  const [controls, setControls] = useState<"closed" | "pin" | "menu">("closed");
  const finishRef = useRef<(() => void) | null>(null);
  const how = useRef<"next" | "end">("next");
  const stop = (h: "next" | "end") => {
    setControls("closed");
    how.current = h;
    finishRef.current?.();
  };
  return (
    <div className="playscreen playscreen--video">
      <VideoStep
        step={step}
        plannedSessionId={plannedSessionId}
        finishRef={finishRef}
        onDone={(view) => {
          onView(view);
          onDone(how.current);
        }}
      />
      <FullscreenButton />
      <LongPress label={t("run.controls")} onTrigger={() => setControls(pinGate ? "pin" : "menu")} />
      {controls !== "closed" && (
        <div className="run-overlay" role="dialog" aria-modal="true" aria-labelledby="run-controls-title">
          <Card>
            <div className="handoff__form">
              <h2 id="run-controls-title" className="app-cardtitle">
                {t("run.controls")}
              </h2>
              {controls === "pin" ? (
                <CheckPinForm onOk={() => setControls("menu")} onCancel={() => setControls("closed")} />
              ) : (
                <div className="run-menu">
                  <Button icon={<Play size={18} aria-hidden="true" />} onClick={() => setControls("closed")}>
                    {t("run.resume")}
                  </Button>
                  <Button variant="secondary" icon={<SkipForward size={18} aria-hidden="true" className="emb-flip-rtl" />} onClick={() => stop("next")}>
                    {t("run.skip")}
                  </Button>
                  <Button variant="ghost" icon={<Square size={18} aria-hidden="true" />} onClick={() => stop("end")}>
                    {t("run.end")}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/**
 * Back to full screen, shown on a game or a video only while the page is not full screen (after Escape, or when the
 * browser did not allow it on its own). Nothing where the browser has no full screen.
 */
export function FullscreenButton() {
  const t = useT();
  const on = useFullscreen();
  if (on || !canFullscreen()) return null;
  return (
    <button type="button" className="run-fullscreen" onClick={() => void enterFullscreen()}>
      <Maximize size={16} aria-hidden="true" />
      <span>{t("run.fullscreen")}</span>
    </button>
  );
}

/** A quiet corner button that needs a long press, so a child's tap doesn't open it. Keyboard: Enter or Space. */
function LongPress({ label, onTrigger }: { label: string; onTrigger: () => void }) {
  const timer = useRef(0);
  const [holding, setHolding] = useState(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    setHolding(false);
  };
  return (
    <button
      type="button"
      className={`run-corner${holding ? " run-corner--holding" : ""}`}
      aria-label={label}
      onPointerDown={() => {
        setHolding(true);
        timer.current = window.setTimeout(() => {
          setHolding(false);
          onTrigger();
        }, LONG_PRESS_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onTrigger();
        }
      }}
    >
      <Lock size={16} aria-hidden="true" />
    </button>
  );
}

function Between({ name, n, total, onGo }: { name: string; n: number; total: number; onGo: () => void }) {
  const t = useT();
  const [left, setLeft] = useState(BETWEEN_GAMES_S);
  const go = useRef(onGo);
  go.current = onGo;
  const press = () => {
    void enterFullscreen();
    onGo();
  };
  usePad({ a: press });
  useEffect(() => {
    if (left <= 0) {
      go.current();
      return;
    }
    const id = window.setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [left]);
  return (
    <Shell>
      <Card>
        <div className="handoff__done">
          <p className="app-muted">{t("run.between.count", { n, total })}</p>
          <h1 className="auth__title">{t("run.between.title", { name })}</h1>
          <p className="run-count emb-tnum" aria-live="polite">
            {left}
          </p>
          <Button
            size="lg"
            icon={<Play size={20} aria-hidden="true" />}
            onClick={press}
          >
            {t("run.between.go")}
          </Button>
        </div>
      </Card>
    </Shell>
  );
}

/**
 * The end of a session played at home: a word for the child, then straight back to the list of kids. It waits for
 * the results to be sent (a few seconds at most); anything still waiting is kept on the device and sent again from
 * the portal.
 */
function FinishedAtHome({ child, sending, backUrl }: { child: string; sending: boolean; backUrl: string }) {
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [shown, setShown] = useState(false); // long enough to read
  const [waited, setWaited] = useState(false); // long enough to wait for a slow connection
  useEffect(() => {
    const a = window.setTimeout(() => setShown(true), 2000);
    const b = window.setTimeout(() => setWaited(true), 8000);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, []);
  const leave = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["parent"] });
    navigate(backUrl, { replace: true });
  }, [qc, navigate, backUrl]);
  useEffect(() => {
    if ((shown && !sending) || waited) leave();
  }, [shown, sending, waited, leave]);
  return (
    <Shell>
      <Card>
        <div className="handoff__done">
          <CircleCheck size={56} aria-hidden="true" className="handoff__doneicon" />
          <h1 className="auth__title">{t("run.finished.title", { name: iso(child) })}</h1>
          <p className="auth__subtitle" aria-live="polite">{t("run.finished.saving")}</p>
          <Button variant="secondary" onClick={leave}>{t("run.finished.backNow")}</Button>
        </div>
      </Card>
    </Shell>
  );
}

function Finished({ child, onUnlock, fromParent = false }: { child: string; onUnlock: () => void; fromParent?: boolean }) {
  const t = useT();
  // The adult to hand the device back to: the therapist, or at home the guardian.
  const staff = useMe(!fromParent);
  const parent = useParentMe(fromParent);
  const me = { data: fromParent ? parent.data : staff.data };
  const [asking, setAsking] = useState(false);
  return (
    <Shell>
      <Card>
        <div className="handoff__done">
          <CircleCheck size={56} aria-hidden="true" className="handoff__doneicon" />
          <h1 className="auth__title">
            {t("run.finished.title", { name: iso(child) })}
          </h1>
          <p className="auth__subtitle">
            <Hand size={18} aria-hidden="true" /> {t("run.finished.body", { name: iso(firstName(me.data?.user.name ?? "")) })}
          </p>
          {asking ? (
            <CheckPinForm onOk={onUnlock} onCancel={() => setAsking(false)} />
          ) : (
            <Button variant="secondary" icon={<Lock size={18} aria-hidden="true" />} onClick={() => setAsking(true)}>
              {t("run.finished.therapist")}
            </Button>
          )}
        </div>
      </Card>
    </Shell>
  );
}

// ------------------------------------------------------------------ therapist summary

function Summary({ pkg, played, stepName, retry, backUrl, fromParent = false }: { pkg: LaunchPackage; played: Played[]; stepName: (s: LaunchStep) => string; retry: () => void; backUrl: string; fromParent?: boolean }) {
  const t = useT();
  const intl = useIntl();
  const waiting = played.some((p) => p.send.state === "waiting");
  const notPlayed = pkg.steps.filter((s) => !s.done && !played.some((p) => p.step.assignment_step_id === s.assignment_step_id));
  return (
    <Shell>
      <div className="handoff__form">
        <div>
          <p className="app-muted">{t("run.sessionOf", { seq: pkg.seq, total: pkg.total, name: pkg.assignment.name })}</p>
          <h1 className="auth__title">
            {t("run.summary.title", { name: iso(`${pkg.patient.given_name} ${pkg.patient.family_name}`) })}
          </h1>
        </div>
        {played.length === 0 && <Alert tone="info">{t("run.summary.none")}</Alert>}
        {(pkg.opk_left_out ?? 0) > 0 && <Alert tone="info">{t("run.opkLeftOut", { n: pkg.opk_left_out ?? 0, name: iso(pkg.patient.given_name) })}</Alert>}
        {played.map((p) =>
          p.kind === "video" || p.kind === "opk" ? (
            <Card key={p.id} as="section" labelledBy={`r-${p.id}`}>
              <div className="app-cardrow">
                <h2 id={`r-${p.id}`} className="app-cardtitle">
                  {stepName(p.step)}
                </h2>
                <SendChip s={p.send} />
              </div>
              <p>{p.kind === "opk" ? t(p.view.completed ? "opk.summary.shown" : "opk.summary.stopped", { s: p.view.watched_s }) : (({ id, time }) => t(id, { time }))(viewSummary(p.view))}</p>
            </Card>
          ) : (
          <Card key={p.id} as="section" labelledBy={`r-${p.id}`}>
            <div className="app-cardrow">
              <h2 id={`r-${p.id}`} className="app-cardtitle">
                {stepName(p.step)}
              </h2>
              <SendChip s={p.send} />
            </div>
            <ResultSummary envelope={p.envelope} intl={intl} />
            {p.send.state === "saved" && p.send.receipt.progression && <ProgressionLine p={p.send.receipt.progression} />}
            {p.send.state === "saved" && p.send.receipt.outcome === "accepted" && p.envelope.status === "abandoned" && (
              <p className="app-muted">{t("run.summary.abandoned")}</p>
            )}
          </Card>
          ),
        )}
        {notPlayed.length > 0 && <Alert tone="info">{t("run.summary.notPlayed", { games: notPlayed.map(stepName).join(", ") })}</Alert>}
        {waiting && <Alert tone="warning">{t("run.summary.waiting")}</Alert>}
        <div className="pform__actions">
          {waiting && (
            <Button variant="secondary" icon={<RotateCw size={18} aria-hidden="true" />} onClick={retry}>
              {t("run.summary.retry")}
            </Button>
          )}
          <Link to={backUrl} className="emb-btn emb-btn--primary">
            {t(fromParent ? "run.summary.backHome" as MessageId : "run.summary.done", { name: iso(pkg.patient.given_name) })}
          </Link>
        </div>
      </div>
    </Shell>
  );
}


function SendChip({ s }: { s: Played["send"] }) {
  const t = useT();
  if (s.state === "sending") return <Chip tone="neutral">{t("run.send.sending")}</Chip>;
  if (s.state === "saved") return <Chip tone="success" icon={<CircleCheck size={14} aria-hidden="true" />}>{t("run.send.saved")}</Chip>;
  if (s.state === "waiting") return <Chip tone="warning" icon={<CloudOff size={14} aria-hidden="true" />}>{t("run.send.waiting")}</Chip>;
  return <Chip tone="danger">{t("run.send.rejected")}</Chip>;
}

function ProgressionLine({ p }: { p: { action: "up" | "down" | "hold"; from: number; to: number } }) {
  const t = useT();
  const Icon = p.action === "up" ? ArrowUp : p.action === "down" ? ArrowDown : Minus;
  return (
    <p className="run-prog">
      <Icon size={18} aria-hidden="true" />
      {t("run.progression", { action: p.action, from: p.from, to: p.to })}
    </p>
  );
}

// ------------------------------------------------------------------ PIN forms

export function SetPinForm({ onSaved }: { onSaved: () => void }) {
  const t = useT();
  const [pin, setPinValue] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<MessageId | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!PIN_PATTERN.test(pin)) return setError("kidpin.invalid");
    if (pin !== again) return setError("kidpin.mismatch");
    await setPin(pin);
    setPinValue("");
    setAgain("");
    setError(null);
    onSaved();
  };
  return (
    <form className="handoff__form" onSubmit={(e) => void submit(e)} noValidate>
      <TextField inputMode="numeric" dir="ltr" className="emb-field--code" label={t("kidpin.new")} hint={t("kidpin.hint")} type="password" value={pin} maxLength={6} onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ""))} autoComplete="off" spellCheck={false} />
      <TextField inputMode="numeric" dir="ltr" className="emb-field--code" label={t("kidpin.again")} type="password" value={again} maxLength={6} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ""))} autoComplete="off" spellCheck={false} error={error ? t(error) : undefined} />
      <div className="pform__actions">
        <Button type="submit">{t("kidpin.save")}</Button>
      </div>
    </form>
  );
}

function CheckPinForm({ onOk, onCancel }: { onOk: () => void; onCancel: () => void }) {
  const t = useT();
  const [pin, setPinValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await checkPin(pin);
    setPinValue("");
    if (r.ok) return onOk();
    setError(r.locked_ms ? t("kidpin.locked", { s: Math.ceil(r.locked_ms / 1000) }) : t("kidpin.wrong", { n: r.tries_left }));
  };
  return (
    <form className="handoff__form" onSubmit={(e) => void submit(e)} noValidate>
      <TextField inputMode="numeric" dir="ltr" className="emb-field--code" label={t("kidpin.enter")} type="password" value={pin} maxLength={6} autoFocus onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ""))} autoComplete="off" spellCheck={false} error={error ?? undefined} />
      <div className="pform__actions">
        <Button type="submit">{t("kidpin.unlock")}</Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}
