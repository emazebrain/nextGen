/**
 * What a game's Library card shows besides its name and summary (ADR 0068): a snapshot of the real game in play, and
 * its three leading focuses, the main one first. A focus is one of the skills the game's manifest lists, in words a
 * therapist scans quickly; it says what the game asks for, never what it does to the brain.
 */
import { Aperture, ArrowLeftRight, Blocks, Brain, Clock, Diff, Eye, Hand, ListOrdered, Move, Music, RotateCw, Route, Search, Shuffle, SquareSquare, Undo2, Zap, type LucideIcon } from "lucide-react";
import type { Locale } from "../i18n/index.tsx";

/** Focuses of one kind share a colour, so similar games stand out in the grid. */
export type FocusKind = "memory" | "attention" | "perception" | "thinking" | "movement";

export const FOCUS = {
  visuospatial_wm: { kind: "memory", icon: Brain },
  search_organisation: { kind: "attention", icon: Search },
  visuospatial_attention: { kind: "attention", icon: Aperture },
  selective_attention: { kind: "attention", icon: Eye },
  sustained_attention: { kind: "attention", icon: Clock },
  visual_discrimination: { kind: "perception", icon: Diff },
  depth_perception: { kind: "perception", icon: SquareSquare },
  visual_tracking: { kind: "perception", icon: Eye },
  laterality: { kind: "perception", icon: ArrowLeftRight },
  mental_rotation: { kind: "perception", icon: RotateCw },
  inhibition: { kind: "thinking", icon: Hand },
  /** Inhibition, in a game with a true go/no-go that the therapist switches on. */
  go_no_go: { kind: "thinking", icon: Hand },
  sequencing: { kind: "thinking", icon: ListOrdered },
  rule_switching: { kind: "thinking", icon: Shuffle },
  planning: { kind: "thinking", icon: Route },
  problem_solving: { kind: "thinking", icon: Blocks },
  self_correction: { kind: "thinking", icon: Undo2 },
  reaction_time: { kind: "movement", icon: Zap },
  visuomotor: { kind: "movement", icon: Move },
  motor_planning: { kind: "movement", icon: Route },
  anticipation_timing: { kind: "movement", icon: Clock },
  auditory_motor: { kind: "movement", icon: Music },
} as const satisfies Record<string, { kind: FocusKind; icon: LucideIcon }>;

export type FocusId = keyof typeof FOCUS;

export const GAME_FOCUS: Record<string, readonly [FocusId, FocusId, FocusId]> = {
  "catch-me-if-you-can": ["visual_discrimination", "selective_attention", "visuospatial_attention"],
  "peek-peek": ["visuospatial_wm", "search_organisation", "visuospatial_attention"],
  "picture-trail": ["visuospatial_wm", "inhibition", "reaction_time"],
  "orbital-order": ["sequencing", "rule_switching", "inhibition"],
  "tunnel-rush": ["reaction_time", "visuomotor", "sustained_attention"],
  "beep-beep": ["planning", "problem_solving", "self_correction"],
  "echo-keys": ["auditory_motor", "sustained_attention", "go_no_go"],
  "block-crasher": ["visuomotor", "motor_planning", "sustained_attention"],
  "its-left-its-right": ["laterality", "mental_rotation", "reaction_time"],
  "in-my-skin": ["anticipation_timing", "visual_tracking", "inhibition"],
  "coming-closer": ["depth_perception", "anticipation_timing", "inhibition"],
  "canyon-run": ["visuomotor", "inhibition", "selective_attention"],
  "reef-run": ["visuomotor", "inhibition", "selective_attention"],
  "down-they-go": ["visual_discrimination", "inhibition", "reaction_time"],
};

export const FOCUS_KINDS: readonly FocusKind[] = ["memory", "attention", "perception", "thinking", "movement"];

/** The games with any of the chosen focuses on their card. "Impulse control" also finds go/no-go, which is one form of it. */
export function hasFocus(gameId: string, chosen: readonly FocusId[]): boolean {
  return !!GAME_FOCUS[gameId]?.some((f) => chosen.includes(f) || (f === "go_no_go" && chosen.includes("inhibition")));
}

const PICTURES = import.meta.glob<string>("./cards/*.webp", { eager: true, query: "?url", import: "default" });

/** The game's snapshot; one that shows words has a picture per language (`<id>.he.webp`). */
export function gamePicture(id: string, locale: Locale): string | undefined {
  return PICTURES[`./cards/${id}.${locale}.webp`] ?? PICTURES[`./cards/${id}.webp`];
}
