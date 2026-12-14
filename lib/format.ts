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

/** Today's date in the business timezone, YYYY-MM-DD */
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
