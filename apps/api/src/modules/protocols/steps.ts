/** How a protocol step is kept in the database, and how clients see it. */
import { timerPositionFor, timerShown } from "@emb/session-rules";
import { isOpkStep, isVideoStep, type StepInput } from "../../../../../packages/contracts/src/index.ts";

export const STEP_COLUMNS = `game_id, session_mode, duration_s, lives, difficulty_start, hemisphere, timer_position, practice, trial_window_ms, game_params, progression, monochrome, lives_auto, step_type, video_id, region_id, tones_enabled`;

export function stepValues(s: StepInput) {
  // A video step carries no game settings; the not-null game columns get neutral values (ADR 0018).
  if (isVideoStep(s)) return [null, null, null, null, 3, "left", "hidden", "off", null, "{}", null, false, false, "video", s.video_id, null, s.tones_enabled === true];
  // An OPK step (ADR 0044): its side, region and length are columns; what moves is kept in game_params.
  if (isOpkStep(s)) {
    const params = { "opk.object": s.object, ...(s.bg_type ? { "opk.bg_type": s.bg_type } : {}) };
    return [null, null, s.duration_s, null, 3, s.hemisphere, "hidden", "off", null, JSON.stringify(params), null, s.monochrome !== false, false, "opk", null, s.region_id, s.tones_enabled === true];
  }
  // The timer corner is derived from the hemisphere (ADR 0008); only shown or hidden comes from the client.
  return [s.game_id, s.session_mode, s.duration_s, s.lives, s.difficulty_start, s.hemisphere, timerPositionFor(s.hemisphere, timerShown(s.timer_position)), s.practice, s.trial_window_ms, JSON.stringify(s.game_params), s.progression ? JSON.stringify(s.progression) : null, s.monochrome === true, s.lives_auto === true, "game", null, s.region_id ?? null, s.tones_enabled === true];
}

/** One step as clients see it: a video step is just the video; a game step has no video_id. */
export function cleanStep<T extends Record<string, unknown>>(row: T): T {
  if (row.step_type === "video") {
    const out: Record<string, unknown> = { step_type: "video", video_id: row.video_id };
    for (const k of ["id", "ordinal", "current_difficulty", "sessions_completed"]) if (k in row) out[k] = row[k];
    return out as T;
  }
  if (row.step_type === "opk") {
    const params = (row.game_params ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {
      step_type: "opk", hemisphere: row.hemisphere, region_id: row.region_id, duration_s: row.duration_s, object: params["opk.object"], bg_type: params["opk.bg_type"] ?? null,
      monochrome: row.monochrome, tones_enabled: row.tones_enabled,
    };
    for (const k of ["id", "ordinal", "current_difficulty", "sessions_completed"]) if (k in row) out[k] = row[k];
    return out as T;
  }
  const { video_id: _v, ...rest } = row;
  return rest as unknown as T;
}
