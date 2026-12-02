/**
 * Brain regions (design doc §7: hemisphere → lobe → sub-lobe or Brodmann area). "tag" mode: tick the areas a video works on,
 * one tab per hemisphere. "filter" mode: pick one hemisphere, lobe or area to narrow a list. Real tabs, fieldsets
 * and checkboxes, so it works with a keyboard and a screen reader.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, X } from "lucide-react";
import { SelectField } from "@emb/ui";
import type { BrainRegion, RegionRef } from "@emb/contracts";
import { useT, type MessageId } from "../../i18n/index.tsx";

export interface RegionTree {
  hemispheres: BrainRegion[];
  lobesOf: (hemisphereId: string) => BrainRegion[];
  areasOf: (lobeId: string) => BrainRegion[];
  byId: Map<string, BrainRegion>;
}

export function buildRegionTree(regions: BrainRegion[] | undefined): RegionTree {
  const list = regions ?? [];
  const children = new Map<string, BrainRegion[]>();
  for (const r of list) if (r.parent_id) children.set(r.parent_id, [...(children.get(r.parent_id) ?? []), r]);
  // Under a lobe: the table's sub-lobes first, then the Brodmann areas (brain-region filters spec 2026-11-09).
  const rank = (r: BrainRegion) => (r.kind === "sublobe" ? 0 : 1);
  for (const kids of children.values()) kids.sort((a, b) => rank(a) - rank(b) || a.sort - b.sort);
  return {
    hemispheres: list.filter((r) => r.kind === "hemisphere").sort((a, b) => a.sort - b.sort),
    lobesOf: (id) => children.get(id) ?? [],
    areasOf: (id) => children.get(id) ?? [],
    byId: new Map(list.map((r) => [r.id, r])),
  };
}

export function useRegionTree(regions: BrainRegion[] | undefined): RegionTree {
  return useMemo(() => buildRegionTree(regions), [regions]);
}

/** A filter on the library: one node of the tree and everything under it, or a lobe or area code in both hemispheres. */
export type RegionChoice = { kind: "node"; id: string } | { kind: "both"; code: string | null } | null;

export function regionParams(c: RegionChoice): { region?: string; code?: string } {
  if (!c) return {};
  if (c.kind === "node") return { region: c.id };
  return c.code ? { code: c.code } : {};
}

/** Both hemispheres share lobe and area codes, so the first hemisphere's tree names the choices. */
export function bothSelection(tree: RegionTree, code: string | null): { lobe: string; area: string } {
  const first = tree.hemispheres[0];
  if (!code || !first) return { lobe: "", area: "" };
  for (const l of tree.lobesOf(first.id)) {
    if (l.code === code) return { lobe: l.code, area: "" };
    const a = tree.areasOf(l.id).find((x) => x.code === code);
    if (a) return { lobe: l.code, area: a.code };
  }
  return { lobe: "", area: "" };
}

/** "Left · BA44", "Right · Cerebellum", "Left · Frontal lobe" — short enough for a chip. */
export function useRegionChip() {
  const t = useT();
  return (r: RegionRef, tree: RegionTree) => {
    const side = t(r.path.startsWith("left") ? "regions.short.left" : "regions.short.right");
    if (r.kind === "hemisphere") return side;
    const label = r.kind === "area" && r.code.startsWith("ba") ? r.code.toUpperCase() : (tree.byId.get(r.id)?.label ?? r.code);
    return `${side} · ${label}`;
  };
}

export function RegionTagPicker({ tree, value, onChange }: { tree: RegionTree; value: string[]; onChange: (ids: string[]) => void }) {
  const t = useT();
  const base = useId();
  const [active, setActive] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const chosen = new Set(value);
  const toggle = (id: string, on: boolean) => onChange(on ? [...value, id] : value.filter((v) => v !== id));
  const onKey = (e: KeyboardEvent) => {
    const n = tree.hemispheres.length;
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const step = e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
    if (!step) return;
    e.preventDefault();
    const next = (active + step + n) % n;
    setActive(next);
    tabs.current[next]?.focus();
  };
  const count = (hemiId: string) => tree.lobesOf(hemiId).reduce((sum, l) => sum + tree.areasOf(l.id).filter((a) => chosen.has(a.id)).length, 0);
  // Each lobe is a drop-down that stays shut until asked for, so the whole picker is a few rows tall. Its tick boxes
  // are only built while it is open.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const flip = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const chip = useRegionChip();
  const picked = value.map((id) => tree.byId.get(id)).filter((r): r is BrainRegion => !!r);
  return (
    <div role="group" aria-labelledby={`${base}-label`} className="region-picker">
      <p id={`${base}-label`} className="emb-field__label">
        {t("regions.label")}
      </p>
      {picked.length === 0 ? (
        <p className="emb-field__hint">{t("regions.noneYet")}</p>
      ) : (
        <ul className="region-picker__picked" aria-label={t("regions.chosen")}>
          {picked.map((r) => (
            <li key={r.id} className="region-picker__chip">
              <span>{chip(r, tree)}</span>
              <button type="button" className="region-picker__remove" aria-label={t("regions.remove", { name: chip(r, tree) })} onClick={() => toggle(r.id, false)}>
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div role="tablist" aria-label={t("regions.hemisphere")} className="region-picker__tabs" onKeyDown={onKey}>
        {tree.hemispheres.map((h, i) => (
          <button
            key={h.id}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${i}`}
            aria-selected={i === active}
            aria-controls={`${base}-panel-${i}`}
            tabIndex={i === active ? 0 : -1}
            className="region-picker__tab"
            onClick={() => setActive(i)}
          >
            {h.label}
            {count(h.id) > 0 && <span className="region-picker__count">{t("regions.selected", { count: count(h.id) })}</span>}
          </button>
        ))}
      </div>
      {tree.hemispheres.map((h, i) => (
        <div key={h.id} role="tabpanel" id={`${base}-panel-${i}`} aria-labelledby={`${base}-tab-${i}`} hidden={i !== active} className="region-picker__panel">
          {i === active &&
            tree.lobesOf(h.id).map((lobe) => {
              const areas = tree.areasOf(lobe.id);
              const n = areas.filter((a) => chosen.has(a.id)).length;
              const isOpen = open.has(lobe.id);
              return (
                <div key={lobe.id} className={isOpen ? "region-picker__lobe is-open" : "region-picker__lobe"}>
                  <button type="button" className="region-picker__toggle" aria-expanded={isOpen} aria-controls={`${base}-lobe-${lobe.id}`} onClick={() => flip(lobe.id)}>
                    <span className="region-picker__lobe-name">{lobe.label}</span>
                    {n > 0 && <span className="region-picker__count">{t("regions.selected", { count: n })}</span>}
                    <ChevronDown size={18} aria-hidden="true" className="region-picker__chevron" />
                  </button>
                  {isOpen && (
                    <div id={`${base}-lobe-${lobe.id}`} role="group" aria-label={lobe.label} className="region-picker__areas">
                      {areas.map((a) => (
                        <label key={a.id} className="region-picker__area">
                          <input type="checkbox" checked={chosen.has(a.id)} onChange={(e) => toggle(a.id, e.target.checked)} />
                          <span>{a.label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      ))}
    </div>
  );
}

/** Check whether a region or any of its descendants has a video. */
function hasVideos(tree: RegionTree, regionId: string, videoRegionIds: Set<string> | undefined): boolean {
  if (!videoRegionIds) return true; // No filter data → show everything
  if (videoRegionIds.has(regionId)) return true;
  // Check children (lobes under hemisphere, areas under lobe)
  for (const child of tree.lobesOf(regionId)) {
    if (videoRegionIds.has(child.id)) return true;
    for (const area of tree.areasOf(child.id)) {
      if (videoRegionIds.has(area.id)) return true;
    }
  }
  // Check areas under a lobe
  for (const area of tree.areasOf(regionId)) {
    if (videoRegionIds.has(area.id)) return true;
  }
  return false;
}

/** Narrow a list to one hemisphere, lobe or area. Returns the id of the most specific choice (or null).
 * When videoRegionIds is provided, only regions with at least one video are shown. */
export function RegionFilter({ tree, value, onChange, videoRegionIds }: { tree: RegionTree; value: RegionChoice; onChange: (c: RegionChoice) => void; videoRegionIds?: Set<string> | undefined }) {
  const t = useT();
  const any = t("regions.any");
  const both = value?.kind === "both";
  const node = value?.kind === "node" ? tree.byId.get(value.id) : undefined;
  const hemi = node ? (node.kind === "hemisphere" ? node : tree.byId.get(node.kind === "lobe" ? node.parent_id! : tree.byId.get(node.parent_id!)!.parent_id!)) : undefined;
  const leaf = node?.kind === "area" || node?.kind === "sublobe";
  const lobeNode = node?.kind === "lobe" ? node : leaf ? tree.byId.get(node.parent_id!) : undefined;
  const sel = both ? bothSelection(tree, value.code) : { lobe: lobeNode?.id ?? "", area: leaf ? node.id : "" };
  // Lobes and areas to offer: the chosen hemisphere's by id, or the first hemisphere's by code when it's both.
  const lobeSource = both ? tree.hemispheres[0] : hemi;
  const allLobes = lobeSource ? tree.lobesOf(lobeSource.id) : [];
  const lobes = videoRegionIds ? allLobes.filter((l) => hasVideos(tree, l.id, videoRegionIds)) : allLobes;
  const lobeOf = both ? lobes.find((l) => l.code === sel.lobe) : lobeNode;
  const allAreas = lobeOf ? tree.areasOf(lobeOf.id) : [];
  const areas = videoRegionIds ? allAreas.filter((a) => videoRegionIds.has(a.id)) : allAreas;
  const key = (r: BrainRegion) => (both ? r.code : r.id);
  const pickLobe = (v: string) => (both ? onChange({ kind: "both", code: v || null }) : onChange(v ? { kind: "node", id: v } : hemi ? { kind: "node", id: hemi.id } : null));
  const pickArea = (v: string) => (both ? onChange({ kind: "both", code: v || sel.lobe || null }) : onChange(v ? { kind: "node", id: v } : lobeNode ? { kind: "node", id: lobeNode.id } : null));
  // Filter hemispheres too — only show those with videos under them
  const hemispheres = videoRegionIds ? tree.hemispheres.filter((h) => hasVideos(tree, h.id, videoRegionIds)) : tree.hemispheres;
  return (
    <div className="region-filter">
      <SelectField
        label={t("regions.hemisphere")}
        value={both ? "both" : (hemi?.id ?? "")}
        onChange={(e) => onChange(e.target.value === "both" ? { kind: "both", code: null } : e.target.value ? { kind: "node", id: e.target.value } : null)}
      >
        <option value="">{any}</option>
        {hemispheres.map((h) => (
          <option key={h.id} value={h.id}>
            {h.label}
          </option>
        ))}
        <option value="both">{t("regions.both")}</option>
      </SelectField>
      <SelectField label={t("regions.lobe")} value={sel.lobe} disabled={!lobeSource} onChange={(e) => pickLobe(e.target.value)}>
        <option value="">{any}</option>
        {lobes.map((l) => (
          <option key={l.id} value={key(l)}>
            {l.label}
          </option>
        ))}
      </SelectField>
      <SelectField label={t("regions.area")} value={sel.area} disabled={!lobeOf} onChange={(e) => pickArea(e.target.value)}>
        <option value="">{any}</option>
        {areas.map((a) => (
          <option key={a.id} value={key(a)}>
            {a.label}
          </option>
        ))}
      </SelectField>
    </div>
  );
}
