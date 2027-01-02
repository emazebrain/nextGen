/** What a race of Canyon Run or Reef Run measured (ADR 0072, 0074), for the therapist: counts first, because one race has few of some things. */
import { Card } from "@emb/ui";
import type { Count, Part, RaceResult } from "@emb/game-sdk/race/metrics";
import { animalLooks } from "../challenge/eye/animals.ts";
import type { EyeSummary } from "../challenge/eye/analysis.ts";
import { useT, type MessageId } from "../i18n/index.tsx";
import { EyesCard } from "../routes/admin/challenge/eyes.tsx";
import { Figures, useFormat } from "../routes/admin/challenge/figures.tsx";
import { clock, StackTable } from "../routes/admin/challenge/shared.tsx";

export function RaceResults({ metrics, eye }: { metrics: Record<string, unknown>; eye: EyeSummary | null }) {
  const t = useT();
  const f = useFormat();
  const race = metrics.race as RaceResult, num = (k: string) => (typeof metrics[k] === "number" ? (metrics[k] as number) : null);
  const of = (c: Count) => (c.of ? t("challenge.of", { n: c.n, of: c.of }) : "–");
  const ms = (v: number | null | undefined, seen: number) => (v == null && seen ? t("race.tooFew") : f.ms(v));
  const row = (key: "obstacles" | "go" | "no_go" | "reaction", parts: Part[]) => ({ key, cells: [t(`race.${key}`), ...parts.map((p) => (key === "reaction" ? ms(p.reaction_ms, p.obstacles.of) : of(p[key])))] });
  const speed = (v: number | null) => (v === null ? "–" : t("race.metresPerSecond", { n: f.num(v, 2) }));
  const signs = race.all.go.of + race.all.no_go.of > 0;
  const rows = (parts: Part[]) => [...(race.all.obstacles.of ? [row("obstacles", parts), row("reaction", parts)] : []), ...(signs ? [row("go", parts), row("no_go", parts)] : [])];
  const looks = eye?.trace ? animalLooks(eye.trace, race.log.animals.map((a) => a.t_ms)) : null;
  return (
    <div className="chal-cards">
      <Card className="chal-card chal-card--wide">
        <h2 className="app-cardtitle">{t("race.title")}</h2>
        <Figures
          caption={t("race.title")}
          compared={false}
          game
          rows={[
            ...(race.all.obstacles.of ? [[t("race.obstacles"), of(race.all.obstacles)] as [string, string], [t("race.reaction"), ms(race.all.reaction_ms, race.all.obstacles.of)] as [string, string], [t("race.varies"), num("reaction_variability") === null ? t("race.tooFew") : f.pct(num("reaction_variability"))] as [string, string]] : []),
            ...(signs ? [[t("race.go"), of(race.all.go)] as [string, string], [t("race.no_go"), of(race.all.no_go)] as [string, string], [t("race.goTime"), ms(num("go_time_ms"), race.all.go.of)] as [string, string], [t("race.stray"), f.num(num("stray_presses"))] as [string, string]] : []),
            [t("race.onRoad"), f.pct(num("on_road"))],
            [t("race.topSpeed"), t("race.kph", { n: f.num(num("top_speed")) })],
            [t("race.streak"), f.num(num("best_streak"))],
          ]}
        />
        <p className="app-muted">{t("race.few")}</p>
      </Card>
      {race.all.obstacles.of > 0 && (
        <Card className="chal-card chal-card--wide">
          <h2 className="app-cardtitle">{t("race.sides")}</h2>
          {/* physical-ok: real sides of the course */}
          <StackTable caption={t("race.sides")} head={[t("challenge.measure"), t("race.fromLeft"), t("race.fromRight")]} rows={[row("obstacles", [race.left, race.right]), row("reaction", [race.left, race.right])]} />
        </Card>
      )}
      {race.log.animals.length > 0 && (
        <Card className="chal-card chal-card--wide">
          <h2 className="app-cardtitle">{t("race.animals")}</h2>
          <p>{t("race.animalsAbout", { n: race.log.animals.length })}</p>
          <StackTable
            caption={t("race.animals")}
            head={[t("challenge.measure"), t("race.withAnimal"), t("race.withoutAnimal")]}
            rows={[...rows([race.animal, race.no_animal]), { key: "sway", cells: [t("race.sway"), speed(num("sway_with_animal")), speed(num("sway_without_animal"))] }]}
          />
          {looks && (
            <>
              <p>{t("race.looksAbout")}</p>
              <StackTable
                caption={t("race.looks")}
                showCaption
                head={[t("race.animal"), t("race.at"), t("race.lookedAt"), t("race.firstLook"), t("race.lookTime")]}
                rows={race.log.animals.map((a, i) => {
                  const l = looks[i];
                  return { key: i, cells: [t("race.animalOf", { kind: a.kind, side: a.side }), clock(a.t_ms / 1000), !l || l.looked === null ? t("challenge.eyes.notMeasured") : t("race.yesNo", { v: l.looked ? "yes" : "no" }), f.ms(l?.first_ms), l?.looked ? f.ms(l.on_ms) : "–"] };
                })}
              />
            </>
          )}
        </Card>
      )}
      <Card className="chal-card chal-card--wide">
        <h2 className="app-cardtitle">{t("race.time")}</h2>
        <StackTable
          caption={t("race.time")}
          head={[t("challenge.measure"), t("race.firstHalf"), t("race.secondHalf")]}
          rows={rows([race.first_half, race.second_half])}
        />
        {race.after_switch && (
          <>
            <p>{t("race.switchAbout")}</p>
            <Figures caption={t("race.switchAbout")} compared={false} game rows={(["go", "no_go"] as const).map((k): [string, string] => [t(`race.${k}` as MessageId), of(race.after_switch![k])])} />
          </>
        )}
      </Card>
      {eye && <EyesCard eye={eye} before={null} facingOnly={false} />}
    </div>
  );
}
