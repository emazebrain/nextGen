import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lineSpacing,
  OPK_REGIONS, OPK_SETTINGS, PATTERNS, PATTERN_MOTION, PICTURE_CATEGORIES, REGION_PATTERN, bgTypeFor, crossingSeconds, defaultObjectFor, directionAt, directionVector,
  OPK_SPEEDS, driftSpeed, extentAlong, fixationShare, fixationSize, objectAllowed, objectSpacing, objectTypesFor, opkSettingFor, parseObject, speedNeedsConfirmation, speedOffered, turnSign, turnSpeed, validSpeed,
} from "../src/index.ts";

/** The product owner's sheet, as sent. */
const SHEET = new URL("../../../docs/superpowers/specs/assets/opk-settings-2026-12-22.csv", import.meta.url);
const REGION_CODE: Record<string, string> = {
  "Cerebelum": "subcortical.cerebellum", "DLPFC": "frontal.dlpfc", "Orbital frontal": "frontal.orbitofrontal", "Parietal": "parietal.parietal_main",
  "Inferior Parietal": "parietal.superior_parietal", "Superior Temporal": "temporal.superior_temporal", "Middle Temporal": "temporal.middle_temporal",
  "inferior Temporal": "temporal.inferior_temporal", "Bainstem - Pons": "subcortical.pons", "Basal Ganglia - Direct": "subcortical.basal_ganglia_direct",
  "Basal Ganglia - Indirect": "subcortical.basal_ganglia_indirect", "Brainstem - Mesencephalon": "subcortical.mesencephalon",
};
function sheetRows() {
  const lines = readFileSync(SHEET, "utf8").trim().split(/\r?\n/).slice(1);
  return lines.map((line) => {
    const cells = [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map((m) => (m[2] ?? m[1] ?? "").trim());
    const [side, lobe, region, colour, type, , size, direction] = cells as string[];
    return { path: `${side!.toLowerCase()}.${REGION_CODE[region!]}`, lobe: lobe!.toLowerCase(), colour: colour!.toLowerCase(), types: type!.toLowerCase().split("/").map((x) => x.trim()).sort(), across: Number(size!.match(/^(\d+)/)![1]), directions: direction!.split(",").map((d) => d.trim().toLowerCase()) };
  });
}

describe("the OPK table", () => {
  it("is the product owner's sheet, row for row", () => {
    const rows = sheetRows();
    expect(rows).toHaveLength(24);
    expect(new Set(rows.map((r) => r.path)).size).toBe(24);
    for (const r of rows) {
      const s = opkSettingFor(r.path);
      expect(s, r.path).not.toBeNull();
      expect({ colour: s!.bg_temperature, types: [...s!.bg_types].sort(), across: s!.objects_across, directions: s!.directions }, r.path).toEqual({ colour: r.colour, types: r.types, across: r.across, directions: r.directions });
      expect(r.path.split(".")[1], r.path).toBe(r.lobe);
    }
    expect(Object.keys(OPK_SETTINGS)).toHaveLength(24);
  });

  it("has twelve regions on each side, cold with 5 across and warm with 10, the cerebellum crossed", () => {
    for (const side of ["left", "right"] as const) for (const region of OPK_REGIONS) expect(opkSettingFor(`${side}.${region}`)).not.toBeNull();
    for (const [path, s] of Object.entries(OPK_SETTINGS)) {
      expect(s.objects_across).toBe(s.bg_temperature === "cold" ? 5 : 10);
      const crossed = path.endsWith("cerebellum");
      expect(s.bg_temperature, path).toBe((path.startsWith("right")) !== crossed ? "cold" : "warm");
    }
    expect(opkSettingFor("left.frontal.ba9")).toBeNull();
    expect(opkSettingFor("left")).toBeNull();
  });

  it("uses the row's background, and the step's choice only where the row allows both", () => {
    expect(bgTypeFor(opkSettingFor("left.frontal.dlpfc")!, "solid")).toBe("textured");
    expect(bgTypeFor(opkSettingFor("left.frontal.orbitofrontal")!, null)).toBe("solid");
    expect(bgTypeFor(opkSettingFor("left.subcortical.pons")!, null)).toBe("textured");
    expect(bgTypeFor(opkSettingFor("left.subcortical.pons")!, "solid")).toBe("solid");
    expect(bgTypeFor(opkSettingFor("left.subcortical.pons")!, "nonsense")).toBe("textured");
  });
});

describe("object types", () => {
  it("offers every pattern and the plain shape on both sides, and pictures only on their own side", () => {
    const left = objectTypesFor("left");
    const right = objectTypesFor("right");
    for (const p of PATTERNS) {
      expect(left).toContain(`pattern:${p}`);
      expect(right).toContain(`pattern:${p}`);
    }
    for (const dots of ["shape:disc", "shape:dots"]) expect(left).toContain(dots);
    for (const dots of ["shape:disc", "shape:dots"]) expect(right).toContain(dots);
    expect(left).toContain("pictures:letters");
    expect(right).not.toContain("pictures:letters");
    expect(right).toContain("pictures:objects_3d");
    expect(left).not.toContain("pictures:objects_3d");
    expect(objectAllowed("left", "pictures:arrows")).toBe(false);
    expect(objectAllowed("right", "pictures:arrows")).toBe(true);
    expect(objectAllowed("right", "pattern:nonsense")).toBe(false);
    expect(new Set([...PICTURE_CATEGORIES.left, ...PICTURE_CATEGORIES.right]).size).toBe(PICTURE_CATEGORIES.left.length + PICTURE_CATEGORIES.right.length);
  });

  it("gives every region a pattern of its own, preselected when the region is chosen", () => {
    expect(new Set(Object.values(REGION_PATTERN)).size).toBe(OPK_REGIONS.length);
    expect(Object.keys(PATTERN_MOTION).sort()).toEqual([...PATTERNS].sort());
    expect(defaultObjectFor("left.frontal.dlpfc")).toBe("pattern:stripes");
    expect(defaultObjectFor("right.subcortical.basal_ganglia_direct")).toBe("pattern:diamonds");
    expect(defaultObjectFor("right.frontal")).toBeNull();
    expect(parseObject("pattern:spiral")).toEqual({ kind: "pattern", pattern: "spiral" });
    expect(parseObject("pictures:letters")).toEqual({ kind: "pictures", category: "letters" });
    expect(parseObject("shape:disc")).toEqual({ kind: "shape", fillsScreen: false });
    expect(parseObject("shape:dots")).toEqual({ kind: "shape", fillsScreen: true });
  });
});

describe("speed, size and direction", () => {
  it("1 Hz is one object across the centre each second, on any screen", () => {
    for (const [w, h] of [[1180, 820], [390, 844], [2560, 1440]] as const) {
      for (const across of [5, 10]) {
        const spacing = objectSpacing("ltr", w, h, across);
        expect(spacing).toBeCloseTo(w / across);
        for (const hz of [1, 3, 10]) {
          // In one second the picture moves hz spacings: hz objects have passed any fixed point.
          expect(driftSpeed(spacing, hz) / spacing).toBeCloseTo(hz);
          expect(crossingSeconds(across, hz)).toBeCloseTo(w / driftSpeed(spacing, hz));
        }
      }
    }
  });

  it("measures 'across' along the direction of movement", () => {
    expect(extentAlong("ttb", 1000, 600)).toBe(600);
    expect(extentAlong("rtl", 1000, 600)).toBe(1000);
    expect(extentAlong("tldbr", 1000, 600)).toBeCloseTo((1000 + 600) * Math.SQRT1_2);
    expect(extentAlong("bldtr", 1000, 600)).toBeCloseTo(extentAlong("brdtl", 1000, 600));
    for (const d of ["ltr", "rtl", "ttb", "btt", "tldbr", "trdbl", "bldtr", "brdtl"] as const) {
      const v = directionVector(d);
      expect(Math.hypot(v.x, v.y)).toBeCloseTo(1);
    }
    expect(directionVector("trdbl")).toEqual({ x: -Math.SQRT1_2, y: Math.SQRT1_2 });
    expect(directionVector("btt")).toEqual({ x: 0, y: -1 });
  });

  it("plays a row's directions in turn, in equal parts of the step", () => {
    const three = ["rtl", "bldtr", "btt"] as const;
    expect(directionAt(three, 60, 0)).toEqual({ direction: "rtl", index: 0, partStart: 0 });
    expect(directionAt(three, 60, 19.9).direction).toBe("rtl");
    expect(directionAt(three, 60, 20)).toEqual({ direction: "bldtr", index: 1, partStart: 20 });
    expect(directionAt(three, 60, 59).direction).toBe("btt");
    // Past the end and before the start it holds the last and the first.
    expect(directionAt(three, 60, 75).direction).toBe("btt");
    expect(directionAt(three, 60, -1).direction).toBe("rtl");
    expect(directionAt(["ttb"], 30, 29).direction).toBe("ttb");
  });

  it("a turning pattern passes hz arms a second, clockwise on a cold row", () => {
    // 5 arms at 1 Hz: a fifth of a turn each second.
    expect(turnSpeed(5, 1)).toBeCloseTo((2 * Math.PI) / 5);
    expect((turnSpeed(10, 10) * 10) / (2 * Math.PI)).toBeCloseTo(10);
    expect(turnSign("cold")).toBe(1);
    expect(turnSign("warm")).toBe(-1);
  });

  it("knows which speeds exist and which need the therapist's confirmation", () => {
    expect(OPK_SPEEDS).toEqual([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
    expect([0, 0.5, 2.5, 4, 4.5, 6].map(speedOffered)).toEqual([false, true, true, true, false, false]);
    // A faster speed set before ADR 0071 still plays.
    expect([0, 0.5, 2.5, 2.3, 4, 10, 11, "3", null].map(validSpeed)).toEqual([false, true, true, false, true, true, false, false, false]);
    expect([null, 0.5, 3, 3.5, 4, 10].map(speedNeedsConfirmation)).toEqual([false, false, false, true, true, true]);
  });
});

describe("the fixation object", () => {
  it("is 1 cm (left) and 2 cm (right) on an iPad 10, whichever way it is held", () => {
    // iPad 10: 820 × 1180 CSS pixels; 1640 px / 264 ppi = 15.78 cm on the shorter side, so 820 px = 15.78 cm.
    const cmPerPx = ((1640 / 264) * 2.54) / 820;
    expect(fixationSize("left", 1180, 820) * cmPerPx).toBeCloseTo(1, 6);
    expect(fixationSize("right", 1180, 820) * cmPerPx).toBeCloseTo(2, 6);
    expect(fixationSize("left", 820, 1180)).toBeCloseTo(fixationSize("left", 1180, 820));
  });

  it("keeps the same share of the screen everywhere", () => {
    expect(fixationShare("left")).toBeCloseTo(0.0634, 3);
    expect(fixationShare("right")).toBeCloseTo(0.1268, 3);
    for (const [w, h] of [[390, 844], [1920, 1080], [3840, 2160]] as const) {
      expect(fixationSize("right", w, h) / Math.min(w, h)).toBeCloseTo(fixationShare("right"));
      expect(fixationSize("right", w, h)).toBeCloseTo(2 * fixationSize("left", w, h));
    }
  });
});

describe("objects in one line", () => {
  it("fit N objects on the line itself, from edge to edge, in every direction", () => {
    expect(lineSpacing("rtl", 1180, 820, 10)).toBeCloseTo(118);
    expect(lineSpacing("btt", 1180, 820, 10)).toBeCloseTo(82);
    // 45 degrees through the centre of a wide screen: from the top edge to the bottom edge.
    expect(lineSpacing("trdbl", 1180, 820, 10)).toBeCloseTo((820 * Math.SQRT2) / 10);
  });
});
