/** Challenge Games (ADR 0047): the clinical rules, and the platform admins' own runs with invented patients. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChallengeGameId, PlayedRules, RuleIssue, Subject } from "@emb/challenge";
import type { RideRecord } from "@emb/game-rider-on-a-storm/report";
import type { RockRecord } from "@emb/game-rock-or-rocket/report";
import type { SignalRecord } from "@emb/game-signal-keeper/report";
import type { SwitchRecord } from "@emb/game-switch-station/report";
import type { CrowdedRecord } from "@emb/game-crowded-sky/report";
import type { OnTimeRecord } from "@emb/game-right-on-time/report";
import type { StarRecord } from "@emb/game-star-route/report";
import type { About } from "../challenge/about.ts";
import type { EyeSummary } from "../challenge/eye/analysis.ts";
import { apiGet, apiSend } from "./http.ts";

export interface SubjectRules {
  subject: Subject;
  /** version null: nobody has approved it yet, these are the starting values. */
  current: { body: Record<string, unknown>; version: number | null; why?: string; approved_at?: string; approved_by?: string };
  draft: { body: Record<string, unknown>; updated_at: string; updated_by: string } | null;
}
export interface ClinicalRules {
  subjects: SubjectRules[];
  lead: { user_id: string; name: string; appointed_at: string } | null;
  can_approve: boolean;
  admins: Array<{ id: string; name: string; me: boolean }>;
  price_cents: number;
}
export interface RuleVersion {
  subject: Subject;
  version: number;
  body: Record<string, unknown>;
  why: string;
  approved_at: string;
  approved_by: string;
}
export interface ChallengeResult {
  id: string;
  game_id: string;
  game_version: string;
  status: "completed" | "aborted";
  recorded_at: string;
  metrics: { ride?: RideRecord; rock?: RockRecord; signal?: SignalRecord; switch?: SwitchRecord; crowded?: CrowdedRecord; ontime?: OnTimeRecord; star?: StarRecord; about?: About };
  eye: EyeSummary | null;
}
export interface ChallengeSet {
  id: string;
  demo_patient: number;
  mine: boolean;
  started_by_name: string;
  started_at: string;
  finished_at: string | null;
  games: string[];
  rules: PlayedRules;
  is_draft: boolean;
  price_cents: number;
  results: ChallengeResult[];
}

const at = "/v1/admin/challenge";
const key = ["admin", "challenge"] as const;
export const DEMO_PATIENTS = [1, 2, 3, 4, 5, 6] as const;

export const useClinicalRules = () => useQuery({ queryKey: [...key, "rules"], queryFn: ({ signal }) => apiGet<ClinicalRules>(`${at}/rules`, { signal }) });
export const useRuleHistory = () => useQuery({ queryKey: [...key, "history"], queryFn: ({ signal }) => apiGet<{ versions: RuleVersion[] }>(`${at}/rules/history`, { signal }).then((r) => r.versions) });
export const useChallengeSets = () => useQuery({ queryKey: [...key, "sets"], queryFn: ({ signal }) => apiGet<{ sets: ChallengeSet[] }>(`${at}/sets`, { signal }).then((r) => r.sets) });
export const useChallengeSet = (id: string) =>
  useQuery({ queryKey: [...key, "sets", id], queryFn: ({ signal }) => apiGet<{ set: ChallengeSet; current_results_rules: Record<string, unknown> }>(`${at}/sets/${id}`, { signal }) });

function useChallengeMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: key }) });
}
export const useSaveDraft = (subject: Subject) => useChallengeMutation((body: unknown) => apiSend<{ updated_at: string }>("PUT", `${at}/rules/${subject}`, { body }));
export const useDiscardDraft = (subject: Subject) => useChallengeMutation((_: void) => apiSend<{ ok: true }>("DELETE", `${at}/rules/${subject}`));
export const useApproveDraft = (subject: Subject) => useChallengeMutation((body: { why: string; draft_updated_at: string }) => apiSend<{ version: number }>("POST", `${at}/rules/${subject}/approve`, body));
export const useNameApprover = () => useChallengeMutation((user_id: string) => apiSend<{ ok: true }>("PUT", `${at}/approver`, { user_id }));
export const useStartSet = () => useChallengeMutation((body: { id: string; demo_patient: number; use_draft: boolean; only_game?: ChallengeGameId }) => apiSend<{ set: ChallengeSet }>("POST", `${at}/sets`, body));
export interface NewResult {
  session_id: string;
  set_id: string;
  game_id: string;
  game_version: string;
  status: "completed" | "aborted";
  metrics: Record<string, unknown>;
  eye: EyeSummary | null;
}
export const useSendResult = () => useChallengeMutation((body: NewResult) => apiSend<{ duplicate: boolean; set_finished: boolean }>("POST", `${at}/results`, body));
export type { RuleIssue };
