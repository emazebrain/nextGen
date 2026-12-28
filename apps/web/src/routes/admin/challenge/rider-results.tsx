/**
 * What happened in a ride (ADR 0047), beside the same invented patient's ride before it when both were played with the
 * same settings. Results and changes only; it says nothing about why, or about the brain.
 */
import type { ReactNode } from "react";
import { Alert, Card, Chip } from "@emb/ui";
import { MEASURES, sameSettings, type Measure } from "@emb/challenge";
import { THING_NAMES } from "@emb/game-rider-on-a-storm/names";
import { STEADY_FROM, summarise, type ReactionSummary, type RideRecord, type RideSummary } from "@emb/game-rider-on-a-storm/report";
import type { ChallengeSet } from "../../../api/challenge.ts";
import type { EyeSummary, GazeSplit } from "../../../challenge/eye/analysis.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { Figures, useFormat, type Row } from "./figures.tsx";
import { StackTable, doneOf, useWhen } from "./shared.tsx";

const RIDER = "rider-on-a-storm";
const rideOf = (s: ChallengeSet | undefined) => doneOf(s, RIDER);

/** The latest earlier finished ride that can be compared: same patient, same settings, same amount of movement, same way of steering. */
export function earlier(set: ChallengeSet, all: ChallengeSet[]): ChallengeSet | undefined {
  const ride = rideOf(set)?.metrics.ride;
  if (ride?.input === "mixed") return undefined; // nothing is like it
  return all
    .filter((s) => s.id !== set.id && s.finished_at && s.demo_patient === set.demo_patient && s.started_at < set.started_at && sameSettings(s.rules, set.rules, RIDER) && rideOf(s)?.metrics.ride?.calm === ride?.calm && rideOf(s)?.metrics.ride?.input === ride?.input)
    .sort((a, b) => (a.started_at < b.started_at ? 1 : -1))[0];
}

/** One finished ride in the results of a set. */
export function RiderPart({ set, all, first }: { set: ChallengeSet; all: ChallengeSet[]; first: Measure[] }) {
  const t = useT();
  const when = useWhen();
  const result = rideOf(set), ride = result?.metrics.ride, before = earlier(set, all);
  if (!ride) return <Alert tone="info">{t("challenge.unfinished")}</Alert>;
  return <RideResults ride={ride} eye={result!.eye} first={first} before={before ? { ride: rideOf(before)!.metrics.ride!, eye: rideOf(before)!.eye, when: when(before.started_at) } : null} />;
}
export function RiderChips({ ride }: { ride: RideRecord | undefined }) {
  const t = useT();
  return (
    <>
      {ride?.input && <Chip>{t("challenge.steeredBy", { way: ride.input })}</Chip>}
      {ride?.calm && <Chip>{t("challenge.calmRun")}</Chip>}
    </>
  );
}

interface Side {
  ride: RideRecord;
  eye: EyeSummary | null;
}
function RideResults({ ride, eye, first, before }: Side & { first: Measure[]; before: (Side & { when: string }) | null }) {
  const t = useT();
  const now = summarise(ride), then = before ? summarise(before.ride) : null;
  // Eyes are shown only when the camera was on.
  const shown = MEASURES.filter((m) => m !== "eyes" || eye);
  const card = (m: Measure) => <MeasureCard key={m} m={m} ride={ride} s={now} eye={eye} before={before && then ? { ride: before.ride, s: then, eye: before.eye, when: before.when } : null} />;
  const rest = shown.filter((m) => !first.includes(m) && m !== "eyes");
  return (
    <div className="chal-stack">
      <Alert tone="info">{before ? t("challenge.results.compared", { when: before.when }) : t("challenge.results.noEarlier")}</Alert>
      <div className="chal-cards">{first.filter((m) => shown.includes(m) && m !== "eyes").map(card)}</div>
      {eye && card("eyes")}
      {rest.length > 0 && (
        <details className="pform__more">
          <summary>{t("challenge.results.more")}</summary>
          <div className="chal-cards">{rest.map(card)}</div>
        </details>
      )}
    </div>
  );
}

function MeasureCard({ m, ride, s, eye, before: b }: { m: Measure; ride: RideRecord; s: RideSummary; eye: EyeSummary | null; before: { ride: RideRecord; s: RideSummary; eye: EyeSummary | null; when: string } | null }) {
  const t = useT();
  const f = useFormat();
  const title = t(`challenge.measure.${m}` as MessageId);
  const both = (label: MessageId, pick: (s: RideSummary, r: RideRecord) => ReactNode): Row => [t(label), pick(s, ride), b ? pick(b.s, b.ride) : undefined];
  const body = (): ReactNode => {
    const hits = (r: RideRecord, test: (o: RideRecord["obstacles"][number]) => boolean) => f.num(r.obstacles.filter((o) => !o.extra && test(o)).length);
    const table = (rows: Row[]) => <Figures rows={rows} compared={!!b} caption={title} />;
    switch (m) {
      case "line":
        return (
          <>
            {table([both("challenge.row.offLine", (x) => (x.off_line === null ? t("challenge.nothing") : f.fine(x.off_line)))])}
            <p className="app-muted">{t("challenge.line.hint")}</p>
          </>
        );
      case "reaction": {
        const spread = (r: ReactionSummary) => (r.spread_ms === null ? t("challenge.tooFew") : `±${f.ms(r.spread_ms)}`);
        return (
          <>
            {table([
              both("challenge.row.reaction", (x) => f.ms(x.reactions.median_ms)),
              both("challenge.row.reactions", (x) => t("challenge.of", { n: x.reactions.n, of: x.reactions.of })),
              both("challenge.row.steady", (x) => spread(x.reactions)),
              ...(["left", "right"] as const).map((side) => both(`challenge.row.reaction.${side}`, (x) => f.ms(x.reactions_by_side[side].median_ms))),
              ...(["left", "right"] as const).map((side) => both(`challenge.row.avoided.${side}`, (x) => f.share(x.by_side[side].avoided))),
              both("challenge.row.pauses", (_, r) => f.num(r.interruptions)),
            ])}
            <p className="app-muted">{t("challenge.reaction.hint", { least: STEADY_FROM })}</p>
          </>
        );
      }
      case "obstacles":
        return table([both("challenge.row.avoided", (x) => f.share(x.avoided)), ...(["meteor", "block", "alien"] as const).map((o) => both(`challenge.row.hit.${o}`, (_, r) => hits(r, (x) => x.type === o && x.outcome === "hit"))), both("challenge.row.protected", (_, r) => hits(r, (x) => x.outcome === "protected"))]);
      case "counting":
        return table([both("challenge.row.correct", (x) => f.count(x.counting)), both("challenge.row.offBy", (x) => f.num(x.counting.off_by, 1)), both("challenge.row.unanswered", (x) => f.num(x.counting.asked - x.counting.answered))]);
      case "tokens":
        return table([both("challenge.row.tokens", (_, r) => f.num(r.tokens_total)), both("challenge.row.tokensShare", (x) => f.share(x.tokens))]);
      case "sides":
        return (
          <>
            {table((["left", "right", "straight"] as const).map((p) => both(`challenge.row.part.${p}`, (x) => f.share(x.by_part[p].avoided))))}
            <p className="app-muted">{t("challenge.sides.hint")}</p>
          </>
        );
      case "load":
        return table([both("challenge.row.free", (x) => f.share(x.without_counting)), both("challenge.row.counting", (x) => f.share(x.with_counting))]);
      case "sprints":
        return <Sprints ride={ride} />;
      case "object_kinds":
        return table([both("challenge.row.sameObject", (x) => f.count(x.same_object)), both("challenge.row.otherObject", (x) => f.count(x.other_object))]);
      case "first_last":
        return table([both("challenge.row.first", (x) => f.share(x.first_sprint?.avoided)), both("challenge.row.last", (x) => f.share(x.last_sprint?.avoided))]);
      case "speed":
        return table([both("challenge.row.top", (_, r) => t("challenge.kph", { n: r.top_kph })), both("challenge.row.packs", (_, r) => f.num(r.packs.used))]);
      case "eyes":
        return eye && <Eyes eye={eye} before={b?.eye ?? null} />;
    }
  };
  return (
    <Card className={m === "sprints" || m === "eyes" ? "chal-card chal-card--wide" : "chal-card"}>
      <h3 className="app-cardtitle">
        {title} {m === "eyes" && <Chip tone="warning">{t("challenge.experimental")}</Chip>}
      </h3>
      {body()}
    </Card>
  );
}

function Sprints({ ride }: { ride: RideRecord }) {
  const t = useT();
  const f = useFormat();
  const { locale } = usePrefs();
  return (
    <StackTable
      caption={t("challenge.measure.sprints")}
      head={(["sprint", "counted", "right", "answer", "time"] as const).map((k) => t(`challenge.sprint.${k}` as MessageId))}
      rows={ride.sprints.map((x) => ({
        key: x.n,
        cells: [f.num(x.n), localText(THING_NAMES[x.object]!, locale), f.num(x.correct), x.answer === null ? t("challenge.sprint.none") : f.num(x.answer), x.answer_ms === null ? "–" : t("challenge.seconds", { n: Math.round(x.answer_ms / 100) / 10 })],
      }))}
    />
  );
}

/** Eye movement: numbers with what they rest on, and a plain "could not measure" where they rest on too little. */
function Eyes({ eye, before }: { eye: EyeSummary; before: EyeSummary | null }) {
  const t = useT();
  const f = useFormat();
  const looks = (e: EyeSummary | null, side: "left" | "right", k: "looked" | "by_chance"): string => {
    const s = e?.[side];
    if (!s) return t("challenge.eyes.notMeasured");
    const of = s.shown - s.not_measured;
    return of ? t("challenge.of", { n: s[k], of }) : t("challenge.eyes.notMeasured");
  };
  const row = (label: string, pick: (e: EyeSummary) => string): Row => [label, pick(eye), before ? pick(before) : undefined];
  const sides = (["left", "right"] as const).flatMap((side) => [
    row(t(`challenge.eyes.row.looked`, { side }), (e) => looks(e, side, "looked")),
    row(t(`challenge.eyes.row.chance`, { side }), (e) => looks(e, side, "by_chance")),
    row(t(`challenge.eyes.row.time`, { side }), (e) => f.ms(e[side]?.time_ms)),
    row(t(`challenge.eyes.row.missed`, { side }), (e) => f.num(e[side]?.not_measured)),
  ]);
  return (
    <>
      <p>{t("challenge.eyes.about")}</p>
      {eye.reason && <Alert tone="warning">{t(`challenge.eyes.reason.${eye.reason}` as MessageId)}</Alert>}
      <Figures caption={t("challenge.measure.eyes")} compared={!!before} rows={[row(t("challenge.eyes.row.facing"), (e) => (e.facing === null ? t("challenge.eyes.notMeasured") : f.pct(e.facing))), ...(eye.left && eye.right ? sides : []), row(t("challenge.eyes.row.face"), (e) => f.pct(e.face)), row(t("challenge.eyes.row.rate"), (e) => f.num(e.pictures_per_s)), row(t("challenge.eyes.row.error"), (e) => f.pct(e.dot_error))]} />
      {eye.parts && <Gaze parts={eye.parts} />}
      <p className="app-muted">{t("challenge.eyes.limits")}</p>
    </>
  );
}

function Gaze({ parts }: { parts: NonNullable<EyeSummary["parts"]> }) {
  const t = useT();
  const f = useFormat();
  const cell = (g: GazeSplit | null, k: "left" | "middle" | "right") => (g ? f.pct(g[k]) : t("challenge.eyes.notMeasured"));
  return (
    <StackTable
      caption={t("challenge.eyes.where")}
      showCaption
      head={[t("challenge.eyes.part"), t("challenge.eyes.left"), t("challenge.eyes.middle"), t("challenge.eyes.right")]}
      rows={(["left", "right", "straight", "free", "counting"] as const).map((p) => ({ key: p, cells: [t(`challenge.eyes.part.${p}` as MessageId), cell(parts[p], "left"), cell(parts[p], "middle"), cell(parts[p], "right")] }))}
    />
  );
}
