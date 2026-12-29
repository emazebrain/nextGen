/**
 * The explanations on the Clinical Rules pages: why a section or a setting is there, what can go in it, and what it
 * does in the game. The range comes from the same limits the page checks with, so it can't go out of date.
 */
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { InfoTip } from "@emb/ui";
import { useT, type MessageId } from "../../../i18n/index.tsx";

type TipOf<M> = M extends `${infer Page}.tip.${infer Name}.why` ? `${Page}.tip.${Name}` : never;
/** Every explanation in the message catalogue: `<id>.why`, `<id>.effect` and, where there is more to say, `<id>.range`. */
export type TipId = TipOf<MessageId>;

export interface NumberRange {
  limits: readonly [min: number, max: number, step: number];
  start: number;
}
/** `label` is what it explains. `range` is for a number, `start` for a tick box. */
export function Tip({ id, label, range, start }: { id: TipId; label: string; range?: NumberRange; start?: boolean }) {
  const t = useT();
  const has = useIntl().messages;
  const more = `${id}.range` in has ? t(`${id}.range` as MessageId) : null;
  const allowed = range
    ? t("challenge.tip.numbers", { whole: range.limits[2] >= 1 ? "yes" : "no", min: range.limits[0], max: range.limits[1], start: range.start })
    : start !== undefined
      ? t("challenge.tip.onOff", { start: start ? "on" : "off" })
      : null;
  return (
    <Explained label={label} why={t(`${id}.why` as MessageId)} range={[allowed, more].filter(Boolean).join(" ")} effect={t(`${id}.effect` as MessageId)} />
  );
}

/** A result that can be put first on the results screen: what it shows, and that ticking it never changes the game. */
export function MeasureTip({ measure, label }: { measure: string; label: string }) {
  const t = useT();
  return <Explained label={label} why={t(`challenge.tip.measure.${measure}` as MessageId)} range={t("challenge.tip.measure.range")} effect={t("challenge.tip.measure.effect")} />;
}

function Explained({ label, why, range, effect }: { label: string; why: string; range: string; effect: string }) {
  const t = useT();
  return (
    <InfoTip label={t("challenge.tip.about", { name: label })}>
      <span className="chal-tip__title">{label}</span>
      <Part title={t("challenge.tip.why")}>{why}</Part>
      {range && <Part title={t("challenge.tip.range")}>{range}</Part>}
      <Part title={t("challenge.tip.effect")}>{effect}</Part>
    </InfoTip>
  );
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <span className="chal-tip__part">
    <strong>{title}</strong>
    <span>{children}</span>
  </span>
);

/** The title of a card with its explanation. */
export function TippedTitle({ id, children }: { id: TipId; children: string }) {
  return (
    <div className="chal-title">
      <h2 className="app-cardtitle">{children}</h2>
      <Tip id={id} label={children} />
    </div>
  );
}
