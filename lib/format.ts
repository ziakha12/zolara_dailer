export const TZ = process.env.APP_TIMEZONE || "Asia/Karachi";

export const fmtDate = (d: Date | string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" }).format(new Date(d));

export const fmtTime = (d: Date | string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(d));

export function fmtDuration(total: number | string) {
  const s = Math.round(Number(total) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return [h, m, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

/** "just now", "5 min ago", "3 h ago", "2 d ago" */
export function ago(d: Date | string) {
  const s = Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
