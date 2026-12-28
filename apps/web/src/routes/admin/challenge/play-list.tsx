/** Challenge Games (ADR 0047): start a set with an invented patient, and every run so far. Platform admins only. */
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Play } from "lucide-react";
import { Alert, Button, Card, CheckboxField, Chip, DataList, EmptyState, MazeLoader, PageHeader, SelectField, type Column } from "@emb/ui";
import { CHALLENGE_GAMES, gamesOf, isChallengeGame, type ChallengeGameId, type SetRules } from "@emb/challenge";
import { DEMO_PATIENTS, useChallengeSets, useClinicalRules, useStartSet, type ChallengeSet } from "../../../api/challenge.ts";
import { EXPERIENCES, HANDS, type Experience, type Hand } from "../../../challenge/about.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { uuidv7 } from "../../../lib/ids.ts";
import { useTitle } from "../../../lib/title.ts";
import { enterFullscreen } from "../../../session/fullscreen.ts";
import { LoadError } from "../../shared.tsx";
import { routerLink } from "../billing.tsx";
import { NoticeBar, useFlash } from "../common.tsx";
import { ChallengeTabs, VersionChip, clock, useWhen } from "./shared.tsx";

export function ChallengePage() {
  const t = useT();
  const { locale, motion } = usePrefs();
  const navigate = useNavigate();
  const when = useWhen();
  const rules = useClinicalRules();
  const sets = useChallengeSets();
  const start = useStartSet();
  const [notice, setNotice] = useFlash();
  const [form, setForm] = useState({ patient: 1, draft: false, calm: motion === "reduce", eyes: false, hand: "" as Hand | "", experience: "" as Experience | "" });
  const [tried, setTried] = useState(false);
  const setup = useRef<HTMLDivElement>(null);
  useTitle(t("challenge.title"));
  if (rules.isPending || sets.isPending) return <MazeLoader label={t("common.loading")} />;
  if (rules.isError) return <LoadError error={rules.error} retry={() => void rules.refetch()} />;
  if (sets.isError) return <LoadError error={sets.error} retry={() => void sets.refetch()} />;

  const hasDraft = rules.data.subjects.some((s) => s.draft && s.subject !== "results");
  const use_draft = form.draft && hasDraft;
  const bodyOf = (subject: string) => {
    const s = rules.data.subjects.find((x) => x.subject === subject)!;
    return use_draft && s.draft ? { body: s.draft.body, version: null } : s.current;
  };
  const games = gamesOf(bodyOf("set").body as unknown as SetRules);

  const pick = (k: "hand" | "experience", options: readonly string[]) => {
    const missing = tried && !form[k];
    return (
      <div>
        <SelectField label={t(`challenge.about.${k}` as MessageId)} name={k} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} aria-invalid={missing || undefined} aria-describedby={missing ? `about-${k}` : undefined}>
          <option value="">{t("challenge.about.pick")}</option>
          {options.map((o) => (
            <option key={o} value={o}>
              {t(`challenge.about.${k}.${o}` as MessageId)}
            </option>
          ))}
        </SelectField>
        {missing && (
          <p id={`about-${k}`} className="emb-field__error" role="alert">
            {t("challenge.about.missing")}
          </p>
        )}
      </div>
    );
  };

  /** Starts the whole set, or one game alone. */
  const begin = (only?: ChallengeGameId) => {
    const playing = only ? [only] : games;
    const eyes = playing.some((id) => CHALLENGE_ENTRIES[id].eyes), about = playing.some((id) => CHALLENGE_ENTRIES[id].about);
    if (about && (!form.hand || !form.experience)) {
      setTried(true);
      setup.current?.querySelector<HTMLElement>(`select[name=${form.hand ? "experience" : "hand"}]`)?.focus();
      return;
    }
    // Full screen is only given in answer to a press, so it is asked for now.
    void enterFullscreen();
    const id = uuidv7();
    start.mutate(
      { id, demo_patient: form.patient, use_draft, ...(only ? { only_game: only } : {}) },
      {
        onSuccess: () => navigate(`/admin/challenge/play/${id}?${new URLSearchParams({ ...(eyes && form.eyes ? { eyes: "1" } : {}), ...(form.calm ? { calm: "1" } : {}), ...(about ? { hand: form.hand, games: form.experience } : {}) }).toString()}`),
        onError: () => setNotice({ tone: "danger", text: t("challenge.err.start") }),
      },
    );
  };
  const row = (id: ChallengeGameId, alone: boolean) => {
    const entry = CHALLENGE_ENTRIES[id], rule = bodyOf(id), name = localText(entry.manifest.name, locale);
    return (
      <li key={id}>
        <div>
          <strong>{name}</strong>
          <p className="app-muted">{localText(entry.manifest.summary, locale)}</p>
        </div>
        <span className="chal-chips">
          {alone && form.eyes && !entry.eyes && <Chip>{t("challenge.try.noEyes")}</Chip>}
          <Chip>{t("challenge.length", { time: clock(entry.seconds(rule.body)) })}</Chip>
          {alone ? (
            <Button variant="secondary" disabled={start.isPending} loading={start.isPending && start.variables.only_game === id} onClick={() => begin(id)} aria-label={t("challenge.try.goNamed", { name })} icon={<Play size={18} aria-hidden="true" />}>
              {t("challenge.try.go")}
            </Button>
          ) : (
            <VersionChip version={rule.version} />
          )}
        </span>
      </li>
    );
  };

  const columns: Column<ChallengeSet>[] = [
    { id: "patient", header: t("challenge.patient"), primary: true, cell: (s) => t("challenge.patientN", { n: s.demo_patient }) },
    { id: "games", header: t("challenge.games"), cell: (s) => s.games.map((g) => (isChallengeGame(g) ? localText(CHALLENGE_ENTRIES[g].manifest.name, locale) : g)).join(", ") },
    { id: "when", header: t("challenge.started"), cell: (s) => when(s.started_at) },
    { id: "by", header: t("challenge.startedBy"), cell: (s) => <bdi>{s.started_by_name}</bdi> },
    {
      id: "state",
      header: t("challenge.state"),
      cell: (s) => (
        <span className="chal-chips">
          {s.finished_at ? <Chip tone="success">{t("challenge.state.finished")}</Chip> : <Chip>{t("challenge.state.unfinished")}</Chip>}
          {s.is_draft && <Chip tone="warning">{t("challenge.draftRun")}</Chip>}
          {s.results.some((r) => r.eye) && <Chip tone="cold">{t("challenge.eyesOn")}</Chip>}
        </span>
      ),
    },
  ];

  return (
    <div className="app-page">
      <PageHeader title={t("challenge.title")} description={t("challenge.description")} />
      <ChallengeTabs />
      <NoticeBar notice={notice} />
      <div className="chal-stack">
        <Card>
          <h2 className="app-cardtitle">{t("challenge.setup.title")}</h2>
          <div className="pform" ref={setup}>
            <SelectField label={t("challenge.patient")} value={String(form.patient)} onChange={(e) => setForm({ ...form, patient: Number(e.target.value) })}>
              {DEMO_PATIENTS.map((n) => (
                <option key={n} value={n}>
                  {t("challenge.patientN", { n })}
                </option>
              ))}
            </SelectField>
            {pick("hand", HANDS)}
            {pick("experience", EXPERIENCES)}
            <CheckboxField label={t("challenge.start.eyes")} hint={t("challenge.start.eyesHint")} tag={t("challenge.experimental")} checked={form.eyes} onChange={(e) => setForm({ ...form, eyes: e.target.checked })} />
            <CheckboxField label={t("challenge.start.calm")} hint={t("challenge.start.calmHint")} checked={form.calm} onChange={(e) => setForm({ ...form, calm: e.target.checked })} />
            {hasDraft && <CheckboxField label={t("challenge.start.draft")} hint={t("challenge.start.draftHint")} checked={form.draft} onChange={(e) => setForm({ ...form, draft: e.target.checked })} />}
            <Alert tone="info">{t("challenge.start.invented")}</Alert>
          </div>
        </Card>
        <Card>
          <h2 className="app-cardtitle">{t("challenge.try.title")}</h2>
          <p className="app-muted">{t("challenge.try.hint")}</p>
          <ul className="chal-games">{CHALLENGE_GAMES.map((id) => row(id, true))}</ul>
        </Card>
        <Card>
          <h2 className="app-cardtitle">{t("challenge.start.title")}</h2>
          <ul className="chal-games">{games.map((id) => row(id, false))}</ul>
          <form
            className="pform"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              begin();
            }}
          >
            <div className="pform__actions">
              <Button type="submit" size="lg" disabled={start.isPending} loading={start.isPending && !start.variables.only_game} icon={<Play size={18} aria-hidden="true" />}>
                {t("challenge.start.go")}
              </Button>
            </div>
          </form>
        </Card>
        <section>
          <h2 className="app-cardtitle">{t("challenge.runs")}</h2>
          {sets.data.length === 0 ? (
            <EmptyState title={t("challenge.runs.none")}>{t("challenge.runs.noneHint")}</EmptyState>
          ) : (
            <DataList rows={sets.data} columns={columns} getRowKey={(s) => s.id} caption={t("challenge.runs")} getRowHref={(s) => `/admin/challenge/sets/${s.id}`} renderLink={routerLink} />
          )}
        </section>
      </div>
    </div>
  );
}
