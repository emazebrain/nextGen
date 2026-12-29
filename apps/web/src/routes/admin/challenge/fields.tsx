/** Number fields of the Challenge Games settings pages. */
import { useState } from "react";
import { TextField } from "@emb/ui";
import { Tip, type TipId } from "./tips.tsx";

/** Keeps what was typed, so a field can be empty for a moment; the form then holds NaN, which can't be saved. */
function useTyped(value: number, onChange: (v: number) => void) {
  const [text, setText] = useState(String(value));
  const shown = Number(text) === value || (text.trim() === "" && Number.isNaN(value)) ? text : Number.isNaN(value) || value === null ? "" : String(value);
  return { value: shown, onChange: (raw: string) => (setText(raw), onChange(raw.trim() === "" ? NaN : Number(raw))) };
}
export function NumberField({ label, hint, tip, start, value, limits, onChange, error, aside }: { label: string; hint: string; tip: TipId; start: number; value: number; limits: readonly [number, number, number]; onChange: (v: number) => void; error?: string; aside?: string }) {
  const typed = useTyped(value, onChange), [min, max, step] = limits;
  // Any value in the range is accepted, not only the steps of the arrows; the check decides.
  return <TextField label={label} hint={hint} tip={<Tip id={tip} label={label} range={{ limits, start }} />} type="number" inputMode="decimal" min={min} max={max} step={step} value={typed.value} onChange={(e) => typed.onChange(e.target.value)} {...(error ? { error } : {})} {...(aside ? { labelAside: <span className="app-muted emb-tnum">{aside}</span> } : {})} />;
}
export function BareNumber({ label, value, min, max, invalid, onChange }: { label: string; value: number; min: number; max: number; invalid: boolean; onChange: (v: number) => void }) {
  const typed = useTyped(value, onChange);
  return <input className="emb-input chal-num" type="number" inputMode="numeric" aria-label={label} aria-invalid={invalid || undefined} min={min} max={max} value={typed.value} onChange={(e) => typed.onChange(e.target.value)} />;
}
