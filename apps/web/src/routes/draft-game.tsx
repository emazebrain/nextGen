/**
 * A game that is still being built (ADR 0072): its page and its preview. Platform admins only. Nothing is saved; the
 * results of the game just played are shown once, on this device, and are gone with the page.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowLeft, Gamepad2, Play, X } from "lucide-react";
import type { GameManifest, PlatformParams, SessionMode } from "@emb/game-sdk";
import type { EyeLog } from "@emb/game-sdk/eyes";
import type { ResultEnvelope } from "@emb/game-runtime/protocol";
import { timerPositionFor } from "@emb/session-rules";
import { Alert, Button, Card, CheckboxField, Chip, EmptyState, MazeLoader, PageHeader, Segmented, SelectField } from "@emb/ui";
import { useMe } from "../api/queries.ts";
import { ClockMatch, readGame, type Calibration, type EyeSummary } from "../challenge/eye/analysis.ts";
import type { EyeCamera } from "../challenge/eye/reader.ts";
import { CameraStage, DotStage, RetryStage } from "../challenge/eye/stages.tsx";
import { GameDetails } from "../games/GameDetails.tsx";
import { GameFrame } from "../games/GameFrame.tsx";
import { GameSettings, type SettingValues } from "../games/GameSettings.tsx";
import { RaceResults } from "../games/RaceResults.tsx";
import { findDraft, launchParams, localText } from "../games/registry.ts";
import { locales, usePrefs, useT, type Locale } from "../i18n/index.tsx";
import { uuidv7 } from "../lib/ids.ts";
import { noteActivity } from "../lib/idle.ts";
import { useTitle } from "../lib/title.ts";
import { enterFullscreen, exitFullscreen } from "../session/fullscreen.ts";
import { ResultSummary } from "./library.tsx";
import { useIntl } from "react-intl";

/** The game's own settings travel in the address as `s.<name>`; anything its manifest doesn't know is dropped. */
export function settingsFrom(m: GameManifest, q: URLSearchParams): SettingValues {
  const out: SettingValues = {};
  for (const [key, def] of Object.entries(m.paramsSchema.properties)) {
    const raw = q.get(`s.${key}`);
    if (raw === null) continue;
    const v = def.type === "boolean" ? raw === "true" : def.type === "string" ? raw : Number(raw);
    if (def.enum ? def.enum.includes(v as string) : typeof v !== "number" || (v >= (def.minimum ?? -Infinity) && v <= (def.maximum ?? Infinity))) out[key] = v;
  }
  return out;
}
function NotFound() {
  const t = useT();
  return (
    <div className="app-page">
      <Card>
        <EmptyState icon={<Gamepad2 size={28} aria-hidden="true" />} title={t("notFound.title")} />
      </Card>
    </div>
  );
}

export function DraftGamePage() {
  const t = useT();
  const { locale } = usePrefs();
  const me = useMe();
  const navigate = useNavigate();
  const { gameId = "" } = useParams();
  const [q] = useSearchParams();
  const m = findDraft(gameId)!.manifest, id = useId();
  const [mode, setMode] = useState<SessionMode>(m.capabilities.modes.find((x) => x === q.get("mode")) ?? m.recommendedMode ?? "timed");
  const [minutes, setMinutes] = useState(q.get("minutes") ?? String((m.recommendedDurationS ?? 180) / 60));
  const [lives, setLives] = useState(q.get("lives") ?? "3");
  const [difficulty, setDifficulty] = useState(q.get("difficulty") ?? "1");
  const [practice, setPractice] = useState(q.get("practice") !== "off");
  const [lang, setLang] = useState<Locale>((q.get("lang") as Locale | null) ?? locale);
  const [values, setValues] = useState(() => settingsFrom(m, q));
  const [eyes, setEyes] = useState(q.get("eyes") === "1");
  const admin = me.data?.is_platform_admin === true;
  useTitle(admin ? localText(m.name, locale) : t("library.title"));
  if (me.isPending) return <MazeLoader label={t("common.loading")} />;
  if (!admin) return <NotFound />;

  const start = (e: FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams({ mode, minutes, lives, difficulty, practice: practice ? "on" : "off", lang, ...(eyes ? { eyes: "1" } : {}) });
    for (const [k, v] of Object.entries(values)) next.set(`s.${k}`, String(v));
    // With the camera, the whole screen is taken when the camera is ready, because a browser asks about it first.
    if (!eyes) void enterFullscreen();
    navigate(`/library/${m.id}/preview?${next}`);
  };
  return (
    <div className="app-page">
      <Link to="/library" className="app-textlink app-back">
        <ArrowLeft size={18} aria-hidden="true" className="emb-flip-rtl" />
        {t("library.title")}
      </Link>
      <PageHeader title={localText(m.name, locale)} description={localText(m.summary, locale)} />
      <div className="draftgame">
        <Alert tone="info">{t("draft.about")}</Alert>
      <div className="pgrid">
        <Card as="section" labelledBy={`${id}-about`}>
          <h2 id={`${id}-about`} className="app-cardtitle">
            {t("patient.details")} <Chip tone="warning">{t("draft.chip")}</Chip>
          </h2>
          <GameDetails manifest={m} />
          <div className="draftgame__notes">
            {m.hemisphereNote && <p>{localText(m.hemisphereNote[m.capabilities.hemispheres?.[0] ?? "left"], locale)}</p>}
            <p>{t("draft.inputs")}</p>
          </div>
        </Card>
        <Card as="section" labelledBy={`${id}-try`}>
          <form className="pform" onSubmit={start}>
            <h2 id={`${id}-try`} className="app-cardtitle">
              {t("preview.title")}
            </h2>
            <Segmented legend={t("preview.mode")} name="mode" value={mode} onChange={setMode} options={m.capabilities.modes.map((md) => ({ value: md, label: t("game.mode", { mode: md }) }))} />
            <div className="pform__row">
              {mode !== "lives" && (
                <SelectField label={t("preview.duration")} value={minutes} onChange={(e) => setMinutes(e.target.value)}>
                  {["1", "2", "3", "5", "10"].map((n) => (
                    <option key={n} value={n}>
                      {t("preview.durationValue", { n: Number(n) })}
                    </option>
                  ))}
                </SelectField>
              )}
              {mode !== "timed" && (
                <SelectField label={t("preview.lives")} value={lives} onChange={(e) => setLives(e.target.value)}>
                  {Array.from({ length: 9 }, (_, i) => String(i + 1)).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </SelectField>
              )}
              <SelectField label={t("preview.language")} value={lang} onChange={(e) => setLang(e.target.value as Locale)}>
                {locales.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {t(`language.${l}`)}
                  </option>
                ))}
              </SelectField>
            </div>
            <Segmented legend={t("preview.difficulty")} name="difficulty" value={difficulty} onChange={setDifficulty} options={["1", "2", "3", "4", "5"].map((d) => ({ value: d, label: d }))} />
            <CheckboxField label={t("preview.practice")} checked={practice} onChange={(e) => setPractice(e.target.checked)} />
            <CheckboxField label={t("draft.eyes")} hint={t("draft.eyesHelp")} checked={eyes} onChange={(e) => setEyes(e.target.checked)} />
            <details className="pform__more">
              <summary>{t("stepEditor.gameSettings")}</summary>
              <div className="pform">
                <GameSettings manifest={m} values={values} onChange={setValues} id={id} />
              </div>
            </details>
            <div className="pform__actions">
              <Button type="submit" size="lg" icon={<Play size={20} aria-hidden="true" />}>
                {t("preview.start")}
              </Button>
            </div>
          </form>
        </Card>
      </div>
      </div>
    </div>
  );
}

type Stage = "camera" | "dots" | "retry" | "game" | "done" | "error";
/** Full screen: the camera steps when they were asked for, the game in demo mode, and then its results. */
export function DraftPreviewPage() {
  const t = useT();
  const intl = useIntl();
  const { locale } = usePrefs();
  const me = useMe();
  const navigate = useNavigate();
  const { gameId = "" } = useParams();
  const [q] = useSearchParams();
  const game = findDraft(gameId)!, m = game.manifest, name = localText(m.name, locale), wantsEyes = q.get("eyes") === "1";
  const [sessionId] = useState(uuidv7);
  const [stage, setStage] = useState<Stage>(wantsEyes ? "camera" : "game");
  const [result, setResult] = useState<{ envelope: ResultEnvelope; eye: EyeSummary | null } | null>(null);
  const [params] = useState(() => {
    const hemisphere: PlatformParams["hemisphere"] = m.capabilities.hemispheres?.[0] ?? "left"; // physical-ok: the trained hemisphere
    return launchParams({
      session_mode: m.capabilities.modes.find((x) => x === q.get("mode")) ?? "timed",
      duration_s: (Number(q.get("minutes")) || 3) * 60,
      lives: Number(q.get("lives")) || 3,
      difficulty: (Number(q.get("difficulty")) || 1) as PlatformParams["difficulty"],
      hemisphere,
      timer_position: timerPositionFor(hemisphere, true),
      practice: q.get("practice") === "off" ? "off" : "on",
      lang: (q.get("lang") as PlatformParams["lang"]) || locale,
      ...Object.fromEntries(Object.entries(settingsFrom(m, q)).map(([k, v]) => [`${m.id.replace(/-/g, "_")}.${k}`, v])),
    });
  });
  const video = useRef<HTMLVideoElement>(null), camera = useRef<EyeCamera | null>(null), cal = useRef<Calibration | null>(null), match = useRef(new ClockMatch());
  const stopCamera = useCallback(() => {
    camera.current?.stop();
    camera.current = null;
  }, []);
  useEffect(
    () => () => {
      stopCamera();
      void exitFullscreen();
    },
    [stopCamera],
  );
  useEffect(() => camera.current?.pace(stage === "game" ? "ride" : "check"), [stage]);
  useTitle(t("preview.frameTitle", { name }));
  const back = () => navigate(`/library/${m.id}?${q}`);
  if (me.isPending) return <MazeLoader label={t("common.loading")} />;
  if (!me.data?.is_platform_admin) return <NotFound />;

  const ended = (e: ResultEnvelope) => {
    const log = e.metrics.screen as EyeLog | undefined, shift = match.current.shift;
    const eye = camera.current && log && shift !== null ? readGame(cal.current, camera.current.samples, log, shift) : null;
    stopCamera();
    setResult({ envelope: e, eye });
  };
  const close = () => {
    stopCamera();
    void exitFullscreen();
    setStage("done");
  };
  if (stage === "done" || stage === "error")
    return (
      <div className="handoff">
        <main id="main" className="app-page">
          <PageHeader title={name} actions={<Button onClick={back}>{t("draft.again")}</Button>} />
          <div className="draftgame">
          {stage === "error" ? <Alert tone="danger">{t("preview.error")}</Alert> : <Alert tone="info">{t("preview.done")}</Alert>}
          {stage === "done" && result && (result.envelope.metrics.race ? <RaceResults metrics={result.envelope.metrics} eye={result.eye} /> : <ResultSummary envelope={result.envelope} intl={intl} />)}
          </div>
        </main>
      </div>
    );
  return (
    <div className="playscreen chal-play">
      {/* The picture is only ever shown here and never kept. It stays in the page, unseen, during the game, because
          some browsers stop a camera whose picture is not in the page. */}
      {wantsEyes && <video ref={video} className={stage === "camera" ? "chal-play__video" : "chal-play__video is-hidden"} muted playsInline aria-hidden="true" />}
      {stage === "camera" && <CameraStage video={video} camera={camera} onReady={() => setStage("dots")} onWithout={() => (stopCamera(), setStage("game"))} onLeave={back} />}
      {stage === "dots" && (
        <DotStage
          camera={camera}
          onDone={(c) => {
            cal.current = c;
            setStage(c.ok ? "game" : "retry");
          }}
        />
      )}
      {stage === "retry" && <RetryStage cal={cal.current} onAnyway={() => setStage("game")} onAgain={() => setStage("dots")} />}
      {stage === "game" && (
        <>
          <GameFrame
            game={game}
            sessionId={sessionId}
            params={params}
            demo
            title={t("preview.frameTitle", { name })}
            loadingLabel={t("common.loading")}
            onHeartbeat={(h) => {
              match.current.add(performance.now(), h.clock);
              noteActivity();
            }}
            onEnded={ended}
            onClosed={close}
            onError={(message) => {
              console.warn("Game frame error:", message); // no patient data: messages come from the game code
              stopCamera();
              setStage("error");
            }}
          />
          <button type="button" className="playscreen__close" onClick={back}>
            <X size={20} aria-hidden="true" />
            <span>{t("preview.close")}</span>
          </button>
        </>
      )}
    </div>
  );
}
