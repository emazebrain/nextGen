/**
 * Coming Closer on the Progress page (spec 2026-12-08, "Results"): what the child's stops looked like in one session.
 * A sentence, three figures (how far off, which way, how steady), a strip with one mark per round from "too early"
 * through the fit to "too late", and a small table by kind of round. Everything describes this child's own play;
 * no norms, no "at risk" colours, and the marks differ by shape as well as colour.
 */
import { useId, useMemo, useState } from "react";
import { useIntl } from "react-intl";
import type { GameSessionView } from "@emb/contracts";
import { Card, DataList, SelectField, type Column } from "@emb/ui";
import { isRtl, usePrefs, useT } from "../../i18n/index.tsx";

export const COMING_CLOSER = "coming-closer";

/** One round, as the game sends it (games/coming-closer/src/metrics.ts `StopMark`). */
export interface StopMark {
  /** Signed error as a share of the contour's size: negative = early, positive = late; null = no stop. */
  e: number | null;
  c: "e" | "o" | "l" | "n";
  w: "a" | "r";
  k: "c" | "s";
  r: 0 | 1;
  d: string;
  l: number;
}

/** The marks of a session, ignoring anything that is not one (an older or damaged result shows no strip, never an error). */
export function marksOf(session: GameSessionView): StopMark[] {
  const raw = session.metrics.stops;
  if (!Array.isArray(raw)) return [];
  return raw.filter((m): m is StopMark => !!m && typeof m === "object" && ["e", "o", "l", "n"].includes((m as StopMark).c) && ((m as StopMark).e === null || typeof (m as StopMark).e === "number"));
}

const HEADS: Record<string, "right" | "left" | "vertical"> = { ltr: "right", tldbr: "right", bldtr: "right", rtl: "left", trdbl: "left", brdtl: "left", ttb: "vertical", btt: "vertical" };

export interface BreakdownRow {
  id: "approach" | "retreat" | "continuous" | "steps" | "rotation" | "noRotation" | "right" | "left" | "vertical";
  rounds: number;
  onTime: number;
  /** Mean distance from the fit, stopped rounds only; null when none were stopped. */
  error: number | null;
}

export function breakdown(marks: StopMark[]): BreakdownRow[] {
  const groups: [BreakdownRow["id"], (m: StopMark) => boolean][] = [
    ["approach", (m) => m.w === "a"],
    ["retreat", (m) => m.w === "r"],
    ["continuous", (m) => m.k === "c"],
    ["steps", (m) => m.k === "s"],
    ["noRotation", (m) => m.r === 0],
    ["rotation", (m) => m.r === 1],
    ["right", (m) => HEADS[m.d] === "right"],
    ["left", (m) => HEADS[m.d] === "left"],
    ["vertical", (m) => HEADS[m.d] === "vertical"],
  ];
  const rows = groups.map(([id, is]): BreakdownRow => {
    const of = marks.filter(is);
    const errs = of.filter((m) => m.e !== null).map((m) => Math.abs(m.e!));
    return { id, rounds: of.length, onTime: of.filter((m) => m.c === "o").length, error: errs.length ? errs.reduce((s, x) => s + x, 0) / errs.length : null };
  });
  // A split with only one side played says nothing: keep a pair only when both of its rows have rounds.
  const pairs: BreakdownRow["id"][][] = [["approach", "retreat"], ["continuous", "steps"], ["noRotation", "rotation"], ["right", "left", "vertical"]];
  return pairs.flatMap((ids) => {
    const part = rows.filter((r) => ids.includes(r.id) && r.rounds > 0);
    return part.length > 1 ? part : [];
  });
}

/** How far the strip reaches each way, as a share of the contour's size; stops beyond it sit on the edge. */
const REACH = 0.5;
const ZONE = 0.1;

export function ComingCloserCard({ sessions, date }: { sessions: GameSessionView[]; date: (s: string) => string }) {
  const t = useT();
  const intl = useIntl();
  const { locale } = usePrefs();
  const dir = isRtl(locale) ? "rtl" : "ltr";
  const titleId = useId();
  const played = useMemo(() => sessions.filter((s) => s.game_id === COMING_CLOSER && marksOf(s).length > 0).sort((a, b) => b.ended_at.localeCompare(a.ended_at)), [sessions]);
  const [chosen, setChosen] = useState("");
  const session = played.find((s) => s.id === chosen) ?? played[0];
  if (!session) return null;

  const marks = marksOf(session);
  const pct = (v: number) => intl.formatNumber(v, { style: "percent", maximumFractionDigits: 0 });
  const num = (k: string) => (typeof session.metrics[k] === "number" ? (session.metrics[k] as number) : null);
  const onTime = marks.filter((m) => m.c === "o").length;
  const noStop = marks.filter((m) => m.c === "n").length;
  const bias = num("depth_bias");
  const error = num("depth_error");
  const spread = num("depth_spread");
  const lean = bias === null || Math.abs(bias) < 0.03 ? "even" : bias < 0 ? "early" : "late";
  const rows = breakdown(marks);
  const columns: Column<BreakdownRow>[] = [
    { id: "kind", header: t("depth.table.kind"), primary: true, cell: (r) => t(`depth.row.${r.id}`) },
    { id: "rounds", header: t("depth.table.rounds"), numeric: true, cell: (r) => r.rounds },
    { id: "onTime", header: t("depth.table.onTime"), numeric: true, cell: (r) => pct(r.onTime / r.rounds) },
    { id: "error", header: t("depth.table.error"), numeric: true, cell: (r) => (r.error === null ? "—" : pct(r.error)) },
  ];

  // The strip: early on the start side, late on the end side (mirrored in a right-to-left language).
  const W = 640;
  const PAD = 28;
  const x = (e: number) => {
    const u = (Math.max(-REACH, Math.min(REACH, e)) + REACH) / (2 * REACH);
    return PAD + (dir === "rtl" ? 1 - u : u) * (W - 2 * PAD);
  };
  // Marks that would overlap are stacked.
  const stopped = marks.filter((m) => m.e !== null).sort((a, b) => a.e! - b.e!);
  const R = 6;
  const placed: { m: StopMark; cx: number; row: number }[] = [];
  for (const m of stopped) {
    const cx = x(m.e!);
    let row = 0;
    while (placed.some((p) => p.row === row && Math.abs(p.cx - cx) < R * 2 + 1)) row++;
    placed.push({ m, cx, row });
  }
  const rowsUsed = Math.max(1, ...placed.map((p) => p.row + 1));
  const base = 18 + rowsUsed * (R * 2 + 2);
  const H = base + 34;
  const zone = [x(-ZONE), x(ZONE)].sort((a, b) => a - b) as [number, number];

  return (
    <Card as="section" labelledBy={titleId} className="depthstops">
      <div className="progress-head">
        <div className="progress-head__text">
          <h2 id={titleId} className="app-cardtitle">
            {t("depth.title")}
          </h2>
          <p className="app-muted">{t("depth.subtitle")}</p>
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
          {t("depth.sentence", { on: onTime, n: marks.length })} {t(`depth.lean.${lean}`, { by: pct(Math.abs(bias ?? 0)) })}
        </span>
      </p>

      <dl className="progress-tiles">
        <div className="progress-tile">
          <dt>{t("depth.tile.error")}</dt>
          <dd>{error === null ? "—" : pct(error)}</dd>
        </div>
        <div className="progress-tile">
          <dt>{t("depth.tile.lean")}</dt>
          <dd>{bias === null ? "—" : t(`depth.tile.lean.${lean}`, { by: pct(Math.abs(bias)) })}</dd>
        </div>
        <div className="progress-tile">
          <dt>{t("depth.tile.spread")}</dt>
          <dd>{spread === null ? "—" : pct(spread)}</dd>
        </div>
      </dl>

      <figure className="depthstops__strip">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("depth.strip.label", { on: onTime, early: marks.filter((m) => m.c === "e").length, late: marks.filter((m) => m.c === "l").length, none: noStop })}>
          <rect className="depthstops__zone" x={zone[0]} y={6} width={zone[1] - zone[0]} height={base - 2} rx={6} />
          <line className="depthstops__axis" x1={PAD} x2={W - PAD} y1={base + 4} y2={base + 4} />
          <line className="depthstops__fit" x1={x(0)} x2={x(0)} y1={6} y2={base + 8} />
          {placed.map(({ m, cx, row }, i) => {
            const cy = base - R - 2 - row * (R * 2 + 2);
            // On time: a filled dot. Early or late: a ring. Different shapes, so colour is never the only cue.
            return m.c === "o" ? <circle key={i} className="depthstops__dot depthstops__dot--on" cx={cx} cy={cy} r={R} /> : <circle key={i} className="depthstops__dot depthstops__dot--off" cx={cx} cy={cy} r={R - 1.25} />;
          })}
          <text className="depthstops__lbl" x={x(-REACH)} y={H - 6} textAnchor={dir === "rtl" ? "end" : "start"}>
            {t("depth.strip.early")}
          </text>
          <text className="depthstops__lbl" x={x(0)} y={H - 6} textAnchor="middle">
            {t("depth.strip.fit")}
          </text>
          <text className="depthstops__lbl" x={x(REACH)} y={H - 6} textAnchor={dir === "rtl" ? "start" : "end"}>
            {t("depth.strip.late")}
          </text>
        </svg>
        <figcaption className="app-muted">
          <span className="depthstops__key">
            <svg viewBox="0 0 14 14" aria-hidden="true">
              <circle className="depthstops__dot depthstops__dot--on" cx="7" cy="7" r="6" />
            </svg>
            {t("depth.key.on")}
          </span>
          <span className="depthstops__key">
            <svg viewBox="0 0 14 14" aria-hidden="true">
              <circle className="depthstops__dot depthstops__dot--off" cx="7" cy="7" r="4.75" />
            </svg>
            {t("depth.key.off")}
          </span>
          <span>{t("depth.key.zone")}</span>
          {noStop > 0 && <span>{t("depth.key.none", { count: noStop })}</span>}
        </figcaption>
      </figure>

      {rows.length > 0 && <DataList rows={rows} columns={columns} getRowKey={(r) => r.id} caption={t("depth.table.caption")} layout="table" />}
      <p className="app-muted progress-note">{t("depth.note")}</p>
    </Card>
  );
}
