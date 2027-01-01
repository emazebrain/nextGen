/** A game's own settings, drawn from its manifest: the same in the step editor and on a draft game's page. */
import { CheckboxField, Segmented, SelectField } from "@emb/ui";
import type { GameManifest } from "@emb/game-sdk";
import { usePrefs, useT } from "../i18n/index.tsx";
import { localText } from "./registry.ts";

export type SettingValues = Record<string, boolean | number | string>;
const NONE: ReadonlySet<string> = new Set();

/** `locked`: settings that the step's brain region decides. */
export function GameSettings({ manifest: m, values, onChange, locked = NONE, id }: { manifest: GameManifest; values: SettingValues; onChange: (next: SettingValues) => void; locked?: ReadonlySet<string>; id: string }) {
  const t = useT();
  const { locale } = usePrefs();
  return (
    <>
      {Object.entries(m.paramsSchema.properties).map(([key, def]) => {
        // A setting can depend on another (e.g. movement only for a textured background).
        const when = def["x-ui"]?.visibleWhen;
        const valueOf = (k: string) => values[k] ?? (m.paramsSchema.properties[k]?.default as boolean | number | string | undefined);
        // A setting that depends on one the brain region sets stays visible: the row may choose either value.
        if (when && Object.entries(when).some(([k, v]) => !locked.has(k) && valueOf(k) !== v)) return null;
        const label = def["x-ui"] ? localText(def["x-ui"].label, locale) : key;
        if (locked.has(key))
          return (
            <div key={key} className="stepedit__group">
              <p className="emb-field__label">{label}</p>
              <p className="emb-field__hint">{t("stepRegion.lockedByRegion")}</p>
            </div>
          );
        const help = def["x-ui"]?.help ? localText(def["x-ui"].help, locale) : undefined;
        const value = values[key] ?? (def.default as boolean | number | string | undefined);
        if (def.type === "boolean") {
          return (
            <CheckboxField
              key={key}
              label={label}
              {...(help ? { hint: help } : {})}
              checked={value === true}
              onChange={(e) => onChange({ ...values, [key]: e.target.checked })}
            />
          );
        }
        const step = def["x-ui"]?.step ?? 1;
        const options = def.enum ?? (def.minimum !== undefined && def.maximum !== undefined ? Array.from({ length: Math.floor((def.maximum - def.minimum) / step) + 1 }, (_, i) => def.minimum! + i * step) : []);
        const optionLabel = (o: string | number) => {
          const l = def["x-ui"]?.options?.[String(o)];
          return l ? localText(l, locale) : String(o);
        };
        const setValue = (v: string) => onChange({ ...values, [key]: def.type === "string" ? v : Number(v) });
        if (def["x-ui"]?.widget === "segmented") {
          return (
            <div key={key} className="stepedit__group">
              <Segmented legend={label} name={`${id}-${key}`} value={String(value ?? "")} onChange={setValue} options={options.map((o) => ({ value: String(o), label: optionLabel(o) }))} />
              {help && <p className="emb-field__hint">{help}</p>}
            </div>
          );
        }
        return (
          <div key={key} className="emb-field">
            <SelectField label={label} value={String(value ?? "")} onChange={(e) => setValue(e.target.value)}>
              {options.map((o) => (
                <option key={String(o)} value={String(o)}>
                  {optionLabel(o)}
                </option>
              ))}
            </SelectField>
            {help && <p className="emb-field__hint">{help}</p>}
          </div>
        );
      })}
    </>
  );
}
