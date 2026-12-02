// Time left as the original's timer labels show it: the two largest units with a value, numbers unpadded, each with
// its Loc suffix ("6d 21h", "3h 5m", "4m 10s", "12s").
import type { Loc } from "../content/loc";

export function formatTimeLeft(seconds: number, loc: Pick<Loc, "t">): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const [D, H, M, S] = ["TIME_SUFFIX_DAY", "TIME_SUFFIX_HOUR", "TIME_SUFFIX_MINUTE", "TIME_SUFFIX_SECOND"].map((k) => loc.t(k));
  if (d > 0) return `${d}${D} ${h}${H}`;
  if (h > 0) return `${h}${H} ${m}${M}`;
  if (m > 0) return `${m}${M} ${sec}${S}`;
  return `${sec}${S}`;
}
