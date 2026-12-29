/** Pieces the Challenge Games screens share. */
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { useLocation } from "react-router";
import { Chip, TabNav } from "@emb/ui";
import type { ChallengeGameId, Subject } from "@emb/challenge";
import type { ChallengeSet } from "../../../api/challenge.ts";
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
/** The finished game of a set, if there is one. */
export const doneOf = (s: ChallengeSet | undefined, game: ChallengeGameId) => s?.results.find((r) => r.game_id === game && r.status === "completed");
export const subjectName = (s: Subject): MessageId => `challenge.subject.${s}` as MessageId;

/**
 * A table that never runs past its card. Where the card is too narrow for the columns, every row becomes a small block
 * with the column's name beside or above each value (app.css). The roles are written out because some browsers forget
 * that it is a table once its layout changes.
 */
export function StackTable({ caption, showCaption = false, head, tips = [], rows, className = "" }: { caption: string; showCaption?: boolean; head: string[]; /** Explanations of the columns, in the order of `head`. */ tips?: ReactNode[]; rows: Array<{ key: string | number; cells: ReactNode[] }>; className?: string }) {
  return (
    <div className="chal-tablebox">
      <table role="table" className={`emb-table chal-table ${className}`}>
        <caption className={showCaption ? "chal-caption" : "emb-vh"}>{caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            {head.map((h, i) => (
              <th key={i} role="columnheader" scope="col">
                {tips[i] ? (
                  <span className="emb-tipped">
                    {h}
                    {tips[i]}
                  </span>
                ) : (
                  h
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(({ key, cells: [first, ...rest] }) => (
            <tr key={key} role="row">
              <th role="rowheader" scope="row">
                <span className="chal-table__label" aria-hidden="true">
                  {head[0]}
                </span>
                {first}
              </th>
              {rest.map((c, i) => (
                <td key={i} role="cell">
                  <span className="chal-table__name">
                    <span className="chal-table__label" aria-hidden="true">
                      {head[i + 1]}
                    </span>
                    {tips[i + 1] && <span className="chal-table__tip">{tips[i + 1]}</span>}
                  </span>
                  <span>{c}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
