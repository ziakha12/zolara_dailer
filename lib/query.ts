// server only: mongodb must not reach the browser bundle
import { ObjectId } from "mongodb";
import type { Filters } from "./filters";
import { TZ } from "./format";

/** UTC instant of midnight on that date in TZ */
export function startOfDay(date: string, addDays = 0, timeZone = TZ) {
  const [y, m, d] = date.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d + addDays);
  const offset = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
  };
  // applied twice to handle DST days
  return new Date(wall - offset(wall - offset(wall)));
}

/** MongoDB filter. field = the date field. */
export function match(f: Filters, field: "startedAt" | "createdAt", opts: { search?: boolean; agentField?: string } = {}) {
  const filter: Record<string, unknown> = { [field]: { $gte: startOfDay(f.from), $lt: startOfDay(f.to, 1) } };
  if (f.agent) filter[opts.agentField ?? "agentId"] = new ObjectId(f.agent);
  if (f.direction && !opts.agentField) filter.direction = f.direction;
  if (opts.search && f.search) {
    const re = new RegExp(f.search.replace(/\+/g, "\\+"));
    filter.$or = [{ fromNumber: re }, { toNumber: re }];
  }
  return filter;
}
