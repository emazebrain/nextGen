/**
 * The OPK library (OPK design 2026-12-15, revision of 2026-12-22; ADR 0044): the twelve regions on each side, each
 * with the row of the product owner's table it plays with and its own pattern. Anyone who can build protocols can
 * look here and try a region; nothing is saved. An OPK is added to a protocol as a step, in the protocol builder.
 */
import { useId, useState } from "react";
import { Link } from "react-router";
import { useIntl } from "react-intl";
import { ArrowLeft, Pause, Play } from "lucide-react";
import { defaultObjectFor, OPK_REGIONS, OPK_SPEEDS, opkSettingFor, speedNeedsConfirmation, type OpkObject } from "@emb/opk";
import { Button, Card, CheckboxField, MazeLoader, PageHeader, Segmented, SelectField } from "@emb/ui";
import { usePrefs, useT } from "../i18n/index.tsx";
import { useTitle } from "../lib/title.ts";
import { OpkCanvas } from "../session/opk/OpkStep.tsx";
import { useRegionCatalog } from "./protocols/StepRegion.tsx";
import { OpkThumb, sceneFor, useOpkObjectName } from "./protocols/OpkStepEditor.tsx";

type Side = "left" | "right";
/** A preview never goes above the speed that needs no confirmation. */
const PREVIEW_SPEEDS = OPK_SPEEDS.filter((hz) => !speedNeedsConfirmation(hz));

export function OpkLibraryPage() {
  const t = useT();
  const intl = useIntl();
  const { locale } = usePrefs();
  const id = useId();
  const cat = useRegionCatalog(locale);
  const objectName = useOpkObjectName();
  const [side, setSide] = useState<Side>("left");
  const [code, setCode] = useState<string>(OPK_REGIONS[0]);
  const [playing, setPlaying] = useState(false);
  const [hz, setHz] = useState(1);
  const [mono, setMono] = useState(true);
  useTitle(t("opkLibrary.title"));
  if (!cat) return <MazeLoader label={t("common.loading")} />;

  // An area belongs to a sub-lobe through its link (the table's Brodmann areas), not as its child in the tree.
  const areasOf = (regionId: string) =>
    [...cat.byId.values()]
      .filter((a) => a.kind === "area" && a.sublobe_id === regionId)
      .map((a) => (a.code.startsWith("ba") ? a.code.toUpperCase() : a.label));
  const rowText = (path: string) => {
    const s = opkSettingFor(path);
    return s
      ? t("opk.rowSummary", { temp: s.bg_temperature, n: s.objects_across, directions: intl.formatList(s.directions.map((d) => t("opk.direction", { d })), { type: "conjunction" }), count: s.directions.length })
      : "";
  };
  const path = `${side}.${code}`;
  const setting = opkSettingFor(path);
  const object = defaultObjectFor(path) as OpkObject | null;
  const region = cat.byPath.get(path);
  const scene = setting && object ? { ...sceneFor(setting, { object, monochrome: mono, bg_type: null, duration_s: 3600 }, hz) } : null;

  return (
    <div className="app-page">
      <Link to="/library" className="app-textlink app-back">
        <ArrowLeft size={18} aria-hidden="true" className="emb-flip-rtl" />
        {t("library.title")}
      </Link>
      <PageHeader title={t("opkLibrary.title")} description={t("opkLibrary.intro")} />
      <Segmented<Side>
        legend={t("opk.side")}
        name={`${id}-side`}
        value={side}
        onChange={(s) => {
          setSide(s);
          setPlaying(false);
        }}
        options={(["left", "right"] as const).map((h) => ({ value: h, label: t(h === "left" ? "regions.short.left" : "regions.short.right") }))}
      />
      <div className="opklib">
        <ul className="opklib__list plainlist" aria-label={t("opkLibrary.regions")}>
          {OPK_REGIONS.map((c) => {
            const p = `${side}.${c}`;
            const r = cat.byPath.get(p);
            const s = opkSettingFor(p);
            const o = defaultObjectFor(p);
            if (!r || !s || !o) return null;
            const areas = areasOf(r.id);
            return (
              <li key={c}>
                <button
                  type="button"
                  className={c === code ? "opklib__item is-selected" : "opklib__item"}
                  aria-pressed={c === code}
                  onClick={() => {
                    setCode(c);
                    setPlaying(false);
                  }}
                >
                  <OpkThumb object={o} setting={s} monochrome />
                  <span className="opklib__text">
                    <span className="step__name">{r.label}</span>
                    {areas.length > 0 && <span className="app-muted">{intl.formatList(areas, { type: "unit" })}</span>}
                    <span className="app-muted">{objectName(o)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {scene && region && (
          <Card as="section" labelledBy="opk-preview" className="opklib__preview">
            <div className="app-cardrow">
              <h2 id="opk-preview" className="app-cardtitle">
                {t(side === "left" ? "regions.short.left" : "regions.short.right")} · {region.label}
              </h2>
              <Button icon={playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />} onClick={() => setPlaying(!playing)}>
                {t(playing ? "opk.previewPause" : "opk.previewPlay")}
              </Button>
            </div>
            <div className="opkpreview__screen">
              <OpkCanvas key={JSON.stringify(scene)} scene={scene} lang={locale} playing={playing} label={t("opk.previewLabel")} />
            </div>
            <p className="app-muted">{rowText(path)}</p>
            <div className="pform__row">
              <SelectField label={t("opkLibrary.speed")} value={String(hz)} onChange={(e) => setHz(Number(e.target.value))}>
                {PREVIEW_SPEEDS.map((n) => (
                  <option key={n} value={n}>
                    {t("patientForm.opkHz", { hz: n })}
                  </option>
                ))}
              </SelectField>
              <CheckboxField label={t("opk.monochrome")} checked={mono} onChange={(e) => setMono(e.target.checked)} />
            </div>
            <p className="emb-field__hint">{t("opkLibrary.how")}</p>
          </Card>
        )}
      </div>
    </div>
  );
}
