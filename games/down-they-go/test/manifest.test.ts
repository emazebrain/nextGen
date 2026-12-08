import { describe, expect, it } from "vitest";
import { CATEGORIES } from "@emb/game-sdk/objects";
import { manifest } from "../src/manifest.ts";
import { METRIC_KEYS } from "../src/metrics.ts";
import { MOVEMENT_TYPES } from "../src/plan.ts";
import { strings } from "../src/strings.ts";

describe("manifest", () => {
  it("has the spec's id, levels and modes", () => {
    expect(manifest.id).toBe("down-they-go");
    expect(manifest.name.en).toBe("Down They Go");
    expect(manifest.maxLevel).toBe(30);
    expect(manifest.capabilities.modes).toEqual(["timed", "lives", "timed_lives"]);
    expect(manifest.capabilities.monochrome).toBe(true);
  });

  it("reads every setting of the brain region", () => {
    expect(manifest.regionUse).toEqual({ background: { temperature: "bg_temperature", type: "background" }, direction: true, targetLocation: true, movement: true, rotation: true });
  });

  it("loses a life for one thing only: a full pile", () => {
    expect(manifest.lifeLossEvents.map((e) => e.id)).toEqual(["pile_full"]);
  });

  it("offers every picture category, the movement types, and switches for mismatches and colour variants", () => {
    const p = manifest.paramsSchema.properties;
    expect(Object.keys(p)).toEqual(["category", "movement_type", "bg_temperature", "background", "no_match", "colour_variants"]);
    expect(p.category!.enum).toEqual(["auto", ...CATEGORIES]);
    for (const v of p.movement_type!.enum!) if (v !== "auto") expect(MOVEMENT_TYPES).toContain(v);
    for (const key of ["category", "movement_type", "bg_temperature", "background"]) {
      const def = p[key]!;
      for (const v of def.enum!) {
        const o = def["x-ui"]!.options![String(v)]!;
        expect(o.en, `${key}.${v}`).toBeTruthy();
        expect(o.he, `${key}.${v}`).toBeTruthy();
      }
    }
    for (const key of ["no_match", "colour_variants"]) expect(p[key]).toMatchObject({ type: "boolean", default: true });
  });

  it("names every measure the game sends, leading with accuracy", () => {
    expect(manifest.metrics[0]!.key).toBe("accuracy");
    expect(manifest.metrics.map((m) => m.key).sort()).toEqual([...METRIC_KEYS].sort());
    expect(manifest.taxonomy.skills).toEqual(["visual_discrimination", "inhibition", "reaction_time", "selective_attention"]);
  });

  it("is in English and Hebrew throughout", () => {
    expect(manifest.name.he).toBeTruthy();
    expect(manifest.summary.he).toBeTruthy();
    for (const m of manifest.metrics) expect(m.label.he, m.key).toBeTruthy();
    for (const e of manifest.lifeLossEvents) expect(e.label.he, e.id).toBeTruthy();
    expect(Object.keys(strings.he).sort()).toEqual(Object.keys(strings.en).sort());
  });

  it("calls itself a game-based activity, never an assessment or a treatment", () => {
    const text = JSON.stringify([manifest, strings]).toLowerCase();
    for (const word of ["assessment", "treatment", "diagnos", "אבחון", "אבחנה", "טיפול"]) expect(text).not.toContain(word);
  });

  it("credits the artwork", () => {
    expect(manifest.credits?.en).toContain("Fluent Emoji");
  });
});
