/**
 * Down They Go on the Progress page (spec 2026-12-08, "Results"): one session at a time. A sentence, where the slips
 * came from (each kind points somewhere different), and the two sides compared. Everything describes this child's own
 * play; no norms, no "at risk" colours.
 */
import { useId, useMemo, useState } from "react";
import { useIntl } from "react-intl";
import type { GameSessionView } from "@emb/contracts";
import { Card, DataList, SelectField, type Column } from "@emb/ui";
import { useT } from "../../i18n/index.tsx";

export const DOWN_THEY_GO = "down-they-go";

/** The counts the game sends with a session (games/down-they-go/src/metrics.ts `slipCounts`). */
export interface SlipCounts {
  shown: number;
  matches: number;
  others: number;
  colours: number;
  wrong_side: number;
  wrong_flick: number;
  false_sort: number;
  colour_slip: number;
  missed: number;
}

const KEYS: (keyof SlipCounts)[] = ["shown", "matches", "others", "colours", "wrong_side", "wrong_flick", "false_sort", "colour_slip", "missed"];

/** The counts of a session, or null when they are missing or damaged (then no card, never an error). */
export function slipsOf(session: GameSessionView): SlipCounts | null {
  const raw = session.metrics.slips;
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!KEYS.every((k) => typeof o[k] === "number" && Number.isFinite(o[k]) && (o[k] as number) >= 0)) return null;
  return o as unknown as SlipCounts;
}

export type SlipKind = "wrong_side" | "false_sort" | "colour_slip" | "wrong_flick" | "missed";

/** Each kind of slip with how many times it happened and how many pictures it could have happened to. */
export function slipRows(c: SlipCounts): { kind: SlipKind; count: number; outOf: number }[] {
  const rows: { kind: SlipKind; count: number; outOf: number }[] = [
    { kind: "wrong_side", count: c.wrong_side, outOf: c.matches },
    { kind: "false_sort", count: c.false_sort, outOf: c.others },
    { kind: "colour_slip", count: c.colour_slip, outOf: c.colours },
    { kind: "wrong_flick", count: c.wrong_flick, outOf: c.matches },
    { kind: "missed", count: c.missed, outOf: c.shown },
  ];
  // A kind of picture that was never shown cannot have a slip: leave its row out.
  return rows.filter((r) => r.outOf > 0);
}

/** The kind of slip that happened most, or null when there were none (or a tie at the top says nothing). */
export function mainSlip(c: SlipCounts): SlipKind | null {
  const rows = slipRows(c).sort((a, b) => b.count - a.count);
  if (!rows[0] || rows[0].count === 0) return null;
  return rows[1] && rows[1].count === rows[0].count ? null : rows[0].kind;
}

interface SideRow {
  side: "left" | "right" | "up" | "down";
  accuracy: number;
  rt: number | null;
}

export function DownTheyGoCard({ sessions, date }: { sessions: GameSessionView[]; date: (s: string) => string }) {
  const t = useT();
  const intl = useIntl();
  const titleId = useId();
  const played = useMemo(() => sessions.filter((s) => s.game_id === DOWN_THEY_GO && slipsOf(s) !== null).sort((a, b) => b.ended_at.localeCompare(a.ended_at)), [sessions]);
  const [chosen, setChosen] = useState("");
  const session = played.find((s) => s.id === chosen) ?? played[0];
  const counts = session ? slipsOf(session) : null;
  if (!session || !counts) return null;

  const pct = (v: number) => intl.formatNumber(v, { style: "percent", maximumFractionDigits: 0 });
  const secs = (ms: number) => intl.formatNumber(ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const num = (k: string) => (typeof session.metrics[k] === "number" ? (session.metrics[k] as number) : null);
  const wrong = counts.wrong_side + counts.wrong_flick + counts.false_sort + counts.colour_slip + counts.missed;
  const right = Math.max(0, counts.shown - wrong);
  const rows = slipRows(counts);
  const most = mainSlip(counts);
  const top = Math.max(1, ...rows.map((r) => r.count / r.outOf));
  const sides: SideRow[] = (["left", "right", "up", "down"] as const).flatMap((side) => {
    const accuracy = num(`${side}_accuracy`);
    return accuracy === null ? [] : [{ side, accuracy, rt: num(`${side}_rt_ms`) }];
  });
  const columns: Column<SideRow>[] = [
    { id: "side", header: t("sorting.side"), primary: true, cell: (r) => t(`sorting.side.${r.side}`) },
    { id: "accuracy", header: t("sorting.side.accuracy"), numeric: true, cell: (r) => pct(r.accuracy) },
    { id: "rt", header: t("sorting.side.rt"), numeric: true, cell: (r) => (r.rt === null ? "—" : t("sorting.seconds", { s: secs(r.rt) })) },
  ];

  return (
    <Card as="section" labelledBy={titleId} className="sortslips">
      <div className="progress-head">
        <div className="progress-head__text">
          <h2 id={titleId} className="app-cardtitle">
            {t("sorting.title")}
          </h2>
          <p className="app-muted">{t("sorting.subtitle")}</p>
        </div>
        {played.length > 1 && (
          <SelectField label={t("depth.session")} value={session.id} onChange={(e) => setChosen(e.target.value)} className="progress-view">
            {played.map((s) => (
              <option key={s.id} value={s.id}>
                {t("depth.sessionOption", { date: date(s.ended_at), difficulty: s.difficulty })}
              </option>
            ))}
          </SelectField>
        )}
      </div>

      <p className="progress-summary">
        <span>
          {session.rt_median_ms === null ? t("sorting.sentence", { right, n: counts.shown }) : t("sorting.sentenceTimed", { right, n: counts.shown, s: secs(session.rt_median_ms) })}{" "}
          {wrong === 0 ? t("sorting.noSlips") : most ? t("sorting.most", { kind: t(`sorting.most.${most}`) }) : t("sorting.mixed")}
        </span>
      </p>

      <h3 className="sortslips__h">{t("sorting.slips")}</h3>
      <ul className="sortslips__list">
        {rows.map((r) => (
          <li key={r.kind} className="sortslips__row">
            <span className="sortslips__name">
              {t(`sorting.slip.${r.kind}`)}
              <span className="app-muted sortslips__why">{t(`sorting.why.${r.kind}`)}</span>
            </span>
            <span className="sortslips__bar" aria-hidden="true">
              <span style={{ inlineSize: `${Math.round((r.count / r.outOf / top) * 100)}%` }} />
            </span>
            <span className="sortslips__n emb-tnum">{t("sorting.outOf", { count: r.count, outOf: r.outOf })}</span>
          </li>
        ))}
      </ul>

      {sides.length > 1 && (
        <>
          <h3 className="sortslips__h">{t("sorting.sides")}</h3>
          <DataList rows={sides} columns={columns} getRowKey={(r) => r.side} caption={t("sorting.sides")} layout="table" />
        </>
      )}
      <p className="app-muted progress-note">{t("sorting.note")}</p>
    </Card>
  );
}
