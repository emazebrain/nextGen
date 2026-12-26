/** Challenge Games (ADR 0047): start a set with an invented patient, and every run so far. Platform admins only. */
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Play } from "lucide-react";
import { Alert, Button, Card, CheckboxField, Chip, DataList, EmptyState, MazeLoader, PageHeader, SelectField, type Column } from "@emb/ui";
import { gamesOf, isChallengeGame, type SetRules } from "@emb/challenge";
import { riderSettings } from "@emb/game-rider-on-a-storm/settings";
import { DEMO_PATIENTS, useChallengeSets, useClinicalRules, useStartSet, type ChallengeSet } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT } from "../../../i18n/index.tsx";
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
  const [form, setForm] = useState({ patient: 1, draft: false, calm: motion === "reduce", eyes: false });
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

  const begin = (e: FormEvent) => {
    e.preventDefault();
    // Full screen is only given in answer to a press, so it is asked for now.
    void enterFullscreen();
    const id = uuidv7();
    start.mutate(
      { id, demo_patient: form.patient, use_draft },
      {
        onSuccess: () => navigate(`/admin/challenge/play/${id}?${new URLSearchParams({ ...(form.eyes ? { eyes: "1" } : {}), ...(form.calm ? { calm: "1" } : {}) }).toString()}`),
        onError: () => setNotice({ tone: "danger", text: t("challenge.err.start") }),
      },
    );
  };

  const columns: Column<ChallengeSet>[] = [
    { id: "patient", header: t("challenge.patient"), primary: true, cell: (s) => t("challenge.patientN", { n: s.demo_patient }) },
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
          <h2 className="app-cardtitle">{t("challenge.start.title")}</h2>
          <ul className="chal-games">
            {games.map((id) => {
              const m = CHALLENGE_ENTRIES[id].manifest, rule = bodyOf(id);
              return (
                <li key={id}>
                  <div>
                    <strong>{localText(m.name, locale)}</strong>
                    <p className="app-muted">{localText(m.summary, locale)}</p>
                  </div>
                  <span className="chal-chips">
                    {isChallengeGame(id) && <Chip>{t("challenge.length", { time: clock(riderSettings(rule.body).game_s) })}</Chip>}
                    <VersionChip version={rule.version} />
                  </span>
                </li>
              );
            })}
          </ul>
          <form className="pform" onSubmit={begin}>
            <SelectField label={t("challenge.patient")} value={String(form.patient)} onChange={(e) => setForm({ ...form, patient: Number(e.target.value) })}>
              {DEMO_PATIENTS.map((n) => (
                <option key={n} value={n}>
                  {t("challenge.patientN", { n })}
                </option>
              ))}
            </SelectField>
            <CheckboxField label={t("challenge.start.eyes")} hint={t("challenge.start.eyesHint")} tag={t("challenge.experimental")} checked={form.eyes} onChange={(e) => setForm({ ...form, eyes: e.target.checked })} />
            <CheckboxField label={t("challenge.start.calm")} hint={t("challenge.start.calmHint")} checked={form.calm} onChange={(e) => setForm({ ...form, calm: e.target.checked })} />
            {hasDraft && <CheckboxField label={t("challenge.start.draft")} hint={t("challenge.start.draftHint")} checked={form.draft} onChange={(e) => setForm({ ...form, draft: e.target.checked })} />}
            <Alert tone="info">{t("challenge.start.invented")}</Alert>
            <div className="pform__actions">
              <Button type="submit" size="lg" loading={start.isPending} icon={<Play size={18} aria-hidden="true" />}>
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
