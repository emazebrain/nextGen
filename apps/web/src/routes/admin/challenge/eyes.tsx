/**
 * Eye movement in the results (ADR 0048, 0056), in a box of its own: numbers with what they rest on, and a plain
 * "could not measure" where they rest on too little. It never changes a game's own result.
 */
import { Alert, Card, Chip } from "@emb/ui";
import type { EyeSummary, GazeSplit } from "../../../challenge/eye/analysis.ts";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import { EyeCharts } from "./eye-charts.tsx";
import { Figures, useFormat, type Row } from "./figures.tsx";
import { StackTable } from "./shared.tsx";

/** The box, for a short game. */
export function EyesCard({ eye, before, facingOnly }: { eye: EyeSummary; before: EyeSummary | null; facingOnly: boolean }) {
  const t = useT();
  return (
    <Card className="chal-card chal-card--wide">
      <h3 className="app-cardtitle">
        {t("challenge.measure.eyes")} <Chip tone="warning">{t("challenge.experimental")}</Chip>
      </h3>
      {facingOnly && <p>{t("challenge.eyes.about.facing")}</p>}
      <Eyes eye={eye} before={before} game facingOnly={facingOnly} />
    </Card>
  );
}

export function Eyes({ eye, before, game = false, facingOnly = false }: { eye: EyeSummary; before: EyeSummary | null; /** Say "game" instead of "ride". */ game?: boolean; facingOnly?: boolean }) {
  const t = useT();
  const f = useFormat();
  const none = t("challenge.eyes.notMeasured"), sided = !!(eye.left && eye.right);
  const looks = (e: EyeSummary, side: "left" | "right", k: "looked" | "by_chance"): string => {
    const s = e[side], of = s ? s.shown - s.not_measured : 0;
    return s && of ? t("challenge.of", { n: s[k], of }) : none;
  };
  const row = (label: string, pick: (e: EyeSummary) => string): Row => [label, pick(eye), before ? pick(before) : undefined];
  const sides = (["left", "right"] as const).flatMap((side) => [
    row(t("challenge.eyes.row.looked", { side }), (e) => looks(e, side, "looked")),
    row(t("challenge.eyes.row.chance", { side }), (e) => looks(e, side, "by_chance")),
    row(t("challenge.eyes.row.time", { side }), (e) => f.ms(e[side]?.time_ms)),
    row(t("challenge.eyes.row.missed", { side }), (e) => f.num(e[side]?.not_measured)),
  ]);
  const rows = [
    row(t("challenge.eyes.row.facing"), (e) => (e.facing === null ? none : f.pct(e.facing))),
    ...(sided ? sides : []),
    ...(eye.follow !== undefined ? [row(t("challenge.eyes.row.follow"), (e) => (e.follow === null || e.follow === undefined ? none : f.num(e.follow, 2)))] : []),
    row(t("challenge.eyes.row.face"), (e) => f.pct(e.face)),
    row(t("challenge.eyes.row.rate"), (e) => f.num(e.pictures_per_s)),
    row(t("challenge.eyes.row.error"), (e) => f.pct(e.dot_error)),
    ...(eye.dot_errors ? (["left", "right"] as const).map((side) => row(t("challenge.eyes.row.errorOf", { side }), (e) => ((v) => (v === null ? none : f.pct(v)))(e.dot_errors?.[side] ?? null))) : []), // physical-ok: a person's eyes
  ];
  return (
    <>
      {sided && <p>{t("challenge.eyes.about")}</p>}
      {eye.follow !== undefined && <p>{t("challenge.eyes.about.follow")}</p>}
      {eye.search !== undefined && <p>{t("challenge.eyes.about.search")}</p>}
      {eye.reason && <Alert tone="warning">{t(`challenge.eyes.reason.${eye.reason}` as MessageId)}</Alert>}
      {eye.trace ? <EyeCharts trace={eye.trace} before={before?.trace ?? null} game={game} facingOnly={facingOnly} /> : eye.status !== "not_measured" && <p className="app-muted">{t("challenge.eyechart.older")}</p>}
      <Figures caption={t("challenge.measure.eyes")} compared={!!before} rows={rows} game={game} />
      {eye.parts && <Gaze first={t("challenge.eyes.part")} rows={(["left", "right", "straight", "free", "counting"] as const).map((p) => [t(`challenge.eyes.part.${p}` as MessageId), eye.parts![p]])} />}
      {eye.search !== undefined && <Gaze first={t("challenge.eyes.game")} rows={[[t("challenge.thisGame"), eye.search], ...(before ? ([[t("challenge.gameBefore"), before.search ?? null]] as const) : [])]} />}
      <p className="app-muted">{t("challenge.eyes.limits")}</p>
    </>
  );
}

function Gaze({ first, rows }: { first: string; rows: ReadonlyArray<readonly [label: string, split: GazeSplit | null]> }) {
  const t = useT();
  const f = useFormat();
  return (
    <StackTable
      caption={t("challenge.eyes.where")}
      showCaption
      head={[first, t("challenge.eyes.left"), t("challenge.eyes.middle"), t("challenge.eyes.right")]}
      rows={rows.map(([label, g]) => ({ key: label, cells: [label, ...(["left", "middle", "right"] as const).map((k) => (g ? f.pct(g[k]) : t("challenge.eyes.notMeasured")))] }))}
    />
  );
}
