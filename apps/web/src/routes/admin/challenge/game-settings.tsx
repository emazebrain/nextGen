/** The frame of a Challenge Game's settings page: loading, the title, and a word on what was just saved. */
import type { ReactNode } from "react";
import { MazeLoader, PageHeader } from "@emb/ui";
import type { ChallengeGameId } from "@emb/challenge";
import { useClinicalRules, type ClinicalRules, type SubjectRules } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { useTitle } from "../../../lib/title.ts";
import { LoadError } from "../../shared.tsx";
import { BackLink, NoticeBar, useFlash, type Notice } from "../common.tsx";

export interface SettingsFormProps {
  rule: SubjectRules;
  rules: ClinicalRules;
  onNotice: (n: Notice) => void;
}
export function GameSettingsPage({ id, form }: { id: ChallengeGameId; form: (p: SettingsFormProps) => ReactNode }) {
  const t = useT();
  const { locale } = usePrefs();
  const q = useClinicalRules();
  const [notice, setNotice] = useFlash();
  const name = localText(CHALLENGE_ENTRIES[id].manifest.name, locale), title = t("challenge.settings.title", { name });
  useTitle(title);
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return (
    <div className="app-page">
      <BackLink to="/admin/challenge/rules">{t("challenge.tab.rules")}</BackLink>
      <PageHeader title={title} description={t(`${CHALLENGE_ENTRIES[id].words}.settings.description` as MessageId)} />
      <NoticeBar notice={notice} />
      {form({ rule: q.data.subjects.find((s) => s.subject === id)!, rules: q.data, onNotice: setNotice })}
    </div>
  );
}
