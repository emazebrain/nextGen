/**
 * An OPK step in the protocol builder (OPK design 2026-12-15, revision of 2026-12-22; ADR 0044): the side, one of the
 * twelve regions (which picks the row of the product owner's table: background, how many objects fit across, the
 * direction), one object type chosen from thumbnails — the list follows the side — the length, and black and white.
 * The speed is not here: it is the patient's (their OPK speed), so the same protocol suits everyone.
 */
import { useId, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useIntl } from "react-intl";
import type { OpkStepInput, RegionCatalog } from "@emb/contracts";
import {
  bgTypeFor,
  defaultObjectFor, isSingleLine,
  objectAllowed,
  objectTypesFor,
  OPK_REGIONS,
  opkSettingFor,
  parseObject,
  type OpkObject,
  type OpkSetting,
} from "@emb/opk";
import { Button, CheckboxField, Segmented, SelectField } from "@emb/ui";
import { usePrefs, useT } from "../../i18n/index.tsx";
import { OpkCanvas } from "../../session/opk/OpkStep.tsx";
import { picturesOf, pictureUrl } from "../../session/opk/pictures.ts";
import type { OpkScene } from "../../session/opk/render.ts";
import { useRegionCatalog } from "./StepRegion.tsx";

type Side = "left" | "right";
export const OPK_LENGTHS = [15, 30, 45, 60, 90, 120, 150, 180];
/** The speed thumbnails and previews are drawn at; a session uses the patient's own. */
export const PREVIEW_HZ = 2;

/** The path ("left.frontal.dlpfc") of a step's region, or null while the catalog loads or the region is unknown. */
export const opkPath = (
  cat: RegionCatalog | null,
  regionId: string | null | undefined,
): string | null =>
  cat && regionId ? (cat.byId.get(regionId)?.path ?? null) : null;

/** A new OPK step on a side: the first region, its own pattern, one minute, black and white. */
export function defaultOpkStep(
  cat: RegionCatalog,
  side: Side,
): OpkStepInput | null {
  const path = `${side}.${OPK_REGIONS[0]}`;
  const region = cat.byPath.get(path);
  const object = defaultObjectFor(path);
  if (!region || !object) return null;
  return {
    step_type: "opk",
    hemisphere: side,
    region_id: region.id,
    duration_s: 60,
    object,
    bg_type: null,
    monochrome: true,
  };
}

/** What a step looks like, at the preview speed. */
export function sceneFor(
  setting: OpkSetting,
  s: Pick<OpkStepInput, "object" | "monochrome" | "bg_type" | "duration_s">,
  hz = PREVIEW_HZ,
): OpkScene {
  return {
    object: s.object as OpkObject,
    monochrome: s.monochrome !== false,
    bg_temperature: setting.bg_temperature,
    bg_type: bgTypeFor(setting, s.bg_type),
    objects_across: setting.objects_across,
    directions: setting.directions,
    hz,
    duration_s: s.duration_s,
  };
}

export function useOpkObjectName() {
  const t = useT();
  return (object: string) => {
    const o = parseObject(object as OpkObject);
    return o.kind === "pattern"
      ? t("opk.pattern", { p: o.pattern })
      : o.kind === "pictures"
        ? t("opk.pictures", { c: o.category })
        : t("opk.disc");
  };
}

/** "Right · Parietal · Checkerboard · 1 min · Black and white". */
export function useOpkSummary() {
  const t = useT();
  const { locale } = usePrefs();
  const cat = useRegionCatalog(locale);
  const objectName = useOpkObjectName();
  return (s: OpkStepInput) => {
    const region = cat?.byId.get(s.region_id);
    return [
      t(s.hemisphere === "left" ? "regions.short.left" : "regions.short.right"),
      region?.label ?? null,
      objectName(s.object),
      s.duration_s < 60
        ? t("stepEditor.seconds", { n: s.duration_s })
        : t("step.minutes", { n: Math.round((s.duration_s / 60) * 10) / 10 }),
      s.monochrome !== false ? t("step.monochrome") : t("opk.inColour"),
    ]
      .filter(Boolean)
      .join(" · ");
  };
}

/** One object type as a small still picture: a pattern or the disc drawn as it will be, pictures as a sample of four. */
export function OpkThumb({
  object,
  setting,
  monochrome,
}: {
  object: OpkObject;
  setting: OpkSetting;
  monochrome: boolean;
}) {
  const { locale } = usePrefs();
  const o = parseObject(object);
  if (o.kind === "pictures") {
    return (
      <span
        className={`opkthumb opkthumb--pictures${isSingleLine(object) ? " opkthumb--line" : ""}${monochrome ? " opkthumb--mono" : ""}`}
        aria-hidden="true"
      >
        {picturesOf(o.category, locale, isSingleLine(object) ? 3 : 4).map((p) => {
          const url = pictureUrl(p);
          return url ? (
            <img key={p.id} src={url} alt="" loading="lazy" />
          ) : null;
        })}
      </span>
    );
  }
  // Fewer objects across than in a session, so the shape reads at thumbnail size.
  const scene: OpkScene = {
    object,
    monochrome,
    bg_temperature: setting.bg_temperature,
    bg_type: "solid",
    objects_across: o.kind === "shape" ? 3 : 4,
    directions: setting.directions,
    hz: PREVIEW_HZ,
    duration_s: 60,
  };
  return (
    <span className="opkthumb" aria-hidden="true">
      <OpkCanvas scene={scene} lang={locale} playing={false} />
    </span>
  );
}

export function OpkStepEditor({
  step: s,
  onChange,
}: {
  step: OpkStepInput;
  onChange: (s: OpkStepInput) => void;
}) {
  const t = useT();
  const intl = useIntl();
  const { locale } = usePrefs();
  const id = useId();
  const cat = useRegionCatalog(locale);
  const objectName = useOpkObjectName();
  // The preview moves only while the builder asks it to.
  const [previewing, setPreviewing] = useState(false);
  if (!cat) return <p className="app-muted">{t("common.loading")}</p>;

  const path = opkPath(cat, s.region_id);
  const setting = path ? opkSettingFor(path) : null;
  const regionCode = path ? path.split(".").slice(1).join(".") : OPK_REGIONS[0];

  /** Move to a region on a side. The region's own pattern follows it unless the builder chose something else. */
  const moveTo = (side: Side, code: string) => {
    const nextPath = `${side}.${code}`;
    const region = cat.byPath.get(nextPath);
    if (!region) return;
    const wasDefault = !path || s.object === defaultObjectFor(path);
    const object =
      wasDefault || !objectAllowed(side, s.object)
        ? (defaultObjectFor(nextPath) ?? s.object)
        : s.object;
    onChange({ ...s, hemisphere: side, region_id: region.id, object });
  };

  return (
    <div className="stepedit">
      <Segmented<Side>
        legend={t("opk.side")}
        name={`${id}-side`}
        value={s.hemisphere}
        onChange={(side) => moveTo(side, regionCode)}
        options={(["left", "right"] as const).map((h) => ({
          value: h,
          label: t(h === "left" ? "regions.short.left" : "regions.short.right"),
        }))}
      />
      <div className="pform__row">
        <SelectField
          label={t("opk.region")}
          value={regionCode}
          onChange={(e) => moveTo(s.hemisphere, e.target.value)}
        >
          {OPK_REGIONS.map((code) => (
            <option key={code} value={code}>
              {cat.byPath.get(`${s.hemisphere}.${code}`)?.label ?? code}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("opk.length")}
          value={String(s.duration_s)}
          onChange={(e) =>
            onChange({ ...s, duration_s: Number(e.target.value) })
          }
        >
          {OPK_LENGTHS.map((d) => (
            <option key={d} value={d}>
              {d < 60
                ? t("stepEditor.seconds", { n: d })
                : t("step.minutes", { n: d / 60 })}
            </option>
          ))}
        </SelectField>
      </div>
      {setting && (
        <p className="emb-field__hint">
          {t("opk.rowSummary", {
            temp: setting.bg_temperature,
            n: setting.objects_across,
            directions: intl.formatList(
              setting.directions.map((d) => t("opk.direction", { d })),
              { type: "conjunction" },
            ),
            count: setting.directions.length,
          })}
        </p>
      )}
      {setting && (
        <fieldset className="stepedit__fieldset opkpick">
          <legend className="emb-field__label">{t("opk.object")}</legend>
          <p className="emb-field__hint">
            {t("opk.objectHelp", { h: s.hemisphere })}
          </p>
          <div
            className="opkpick__grid"
            role="radiogroup"
            aria-label={t("opk.object")}
          >
            {objectTypesFor(s.hemisphere).map((object) => (
              <label
                key={object}
                className={
                  s.object === object
                    ? "opkpick__item is-selected"
                    : "opkpick__item"
                }
              >
                <input
                  type="radio"
                  className="emb-vh"
                  name={`${id}-object`}
                  value={object}
                  checked={s.object === object}
                  onChange={() => onChange({ ...s, object })}
                />
                <OpkThumb
                  object={object}
                  setting={setting}
                  monochrome={s.monochrome !== false}
                />
                <span className="opkpick__name">{objectName(object)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <CheckboxField
        label={t("stepEditor.monochrome")}
        {...(setting
          ? { hint: t("opk.monochromeHelp", { temp: setting.bg_temperature }) }
          : {})}
        checked={s.monochrome !== false}
        onChange={(e) => onChange({ ...s, monochrome: e.target.checked })}
      />
      {setting && setting.bg_types.length > 1 && (
        <Segmented<"textured" | "solid">
          legend={t("opk.background")}
          name={`${id}-bg`}
          value={bgTypeFor(setting, s.bg_type)}
          onChange={(v) => onChange({ ...s, bg_type: v })}
          options={(["textured", "solid"] as const).map((v) => ({
            value: v,
            label: t("opk.bgType", { t: v }),
          }))}
        />
      )}
      {setting && (
        <div className="opkpreview">
          <div className="app-cardrow">
            <p className="emb-field__label">{t("opk.preview")}</p>
            <Button
              variant="secondary"
              icon={
                previewing ? (
                  <Pause size={18} aria-hidden="true" />
                ) : (
                  <Play size={18} aria-hidden="true" />
                )
              }
              onClick={() => setPreviewing(!previewing)}
            >
              {t(previewing ? "opk.previewPause" : "opk.previewPlay")}
            </Button>
          </div>
          <div className="opkpreview__screen">
            <OpkCanvas
              key={JSON.stringify(sceneFor(setting, s))}
              scene={{ ...sceneFor(setting, s), duration_s: 3600 }}
              lang={locale}
              playing={previewing}
              label={t("opk.previewLabel")}
            />
          </div>
          <p className="emb-field__hint">
            {t("opk.previewHelp", { hz: PREVIEW_HZ })}
          </p>
        </div>
      )}
    </div>
  );
}
