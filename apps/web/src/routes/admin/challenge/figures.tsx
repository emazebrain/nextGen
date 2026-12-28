/** Numbers and tables that the results of every Challenge Game share. */
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import type { CountSummary, Share } from "@emb/game-rider-on-a-storm/report";
import { useT } from "../../../i18n/index.tsx";

export function useFormat() {
  const intl = useIntl();
  const t = useT();
  return {
    pct: (v: number | null | undefined) => (v === null || v === undefined ? "–" : intl.formatNumber(v, { style: "percent", maximumFractionDigits: 0 })),
    fine: (v: number) => intl.formatNumber(v, { style: "percent", maximumFractionDigits: 1 }),
    num: (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? "–" : intl.formatNumber(v, { maximumFractionDigits: digits })),
    // In a narrow column the line breaks between the percentage and "330 of 462", not inside it.
    share: (s: Share | null | undefined): ReactNode =>
      s && s.share !== null ? (
        <>
          <span className="chal-figures__part">{`${intl.formatNumber(s.share, { style: "percent", maximumFractionDigits: 0 })} ·`}</span> <span className="chal-figures__part">{t("challenge.of", { n: s.n, of: s.of })}</span>
        </>
      ) : (
        t("challenge.nothing")
      ),
    count: (c: CountSummary) => (c.asked ? t("challenge.of", { n: c.correct, of: c.asked }) : t("challenge.nothing")),
    ms: (v: number | null | undefined) => (v === null || v === undefined ? "–" : t("result.ms", { n: Math.round(v) })),
  };
}

export type Row = [label: string, now: ReactNode, before?: ReactNode];
export function Figures({ rows, compared, caption, game = false }: { rows: Row[]; compared: boolean; caption: string; /** Say "game" instead of "ride". */ game?: boolean }) {
  const t = useT();
  return (
    <table className={compared ? "emb-table chal-figures is-compared" : "emb-table chal-figures"}>
      <caption className="emb-vh">{caption}</caption>
      <thead className={compared ? undefined : "emb-vh"}>
        <tr>
          <th scope="col">{t("challenge.measure")}</th>
          <th scope="col">{t(game ? "challenge.thisGame" : "challenge.thisRide")}</th>
          {compared && <th scope="col">{t(game ? "challenge.gameBefore" : "challenge.rideBefore")}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, now, before], i) => (
          <tr key={i}>
            <th scope="row">{label}</th>
            <td className="emb-tnum">{now}</td>
            {compared && <td className="emb-tnum app-muted">{before ?? "–"}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
