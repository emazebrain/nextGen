/** Pieces the Challenge Games screens share. */
import { useIntl } from "react-intl";
import { useLocation } from "react-router";
import { Chip, TabNav } from "@emb/ui";
import type { Subject } from "@emb/challenge";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import { routerLink } from "../billing.tsx";

/** m:ss, the same in every language. */
export const clock = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "–");

export function ChallengeTabs() {
  const t = useT();
  const { pathname } = useLocation();
  const rules = pathname.startsWith("/admin/challenge/rules");
  return (
    <TabNav
      label={t("challenge.title")}
      renderLink={(p) => routerLink(p)}
      tabs={[
        { href: "/admin/challenge", label: t("challenge.tab.play"), active: !rules },
        { href: "/admin/challenge/rules", label: t("challenge.tab.rules"), active: rules },
      ]}
    />
  );
}

/** "Version 3" once approved; before that, that these are only starting values. */
export function VersionChip({ version }: { version: number | null }) {
  const t = useT();
  return version === null ? <Chip tone="warning">{t("challenge.notApproved")}</Chip> : <Chip tone="success">{t("challenge.version", { n: version })}</Chip>;
}

export function useWhen() {
  const intl = useIntl();
  return (iso: string) => intl.formatDate(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
}
export const subjectName = (s: Subject): MessageId => `challenge.subject.${s}` as MessageId;
