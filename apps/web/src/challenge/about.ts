/**
 * What goes with a result besides the game itself (ADR 0050): the kind of device, and what the staff member picked
 * before the start. Only short codes, nothing that tells one device or person from another.
 */
export const HANDS = ["right", "left", "both"] as const;
export const EXPERIENCES = ["never", "sometimes", "often"] as const;
export type Hand = (typeof HANDS)[number];
export type Experience = (typeof EXPERIENCES)[number];
export type DeviceKind = "ipad" | "iphone" | "android_tablet" | "android_phone" | "chromebook" | "mac" | "windows" | "other";
export interface About {
  hand: Hand | null;
  experience: Experience | null;
  device: DeviceKind;
}

export function deviceKind(n: { userAgent: string; maxTouchPoints: number }): DeviceKind {
  const ua = n.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && n.maxTouchPoints > 1)) return "ipad"; // an iPad says that it is a Mac
  if (/iPhone|iPod/.test(ua)) return "iphone";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "android_phone" : "android_tablet";
  if (/CrOS/.test(ua)) return "chromebook";
  if (/Macintosh/.test(ua)) return "mac";
  return /Windows/.test(ua) ? "windows" : "other";
}
const oneOf = <T extends string>(list: readonly T[], x: string | null) => list.find((v) => v === x) ?? null;
export const readAbout = (q: URLSearchParams): About => ({ hand: oneOf(HANDS, q.get("hand")), experience: oneOf(EXPERIENCES, q.get("games")), device: deviceKind(navigator) });
