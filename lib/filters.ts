import { TZ, today } from "./format";

export type SP = Record<string, string | string[] | undefined>;

export const RANGES = {
  today: "Today", yesterday: "Yesterday", "7d": "Last 7 days", "30d": "Last 30 days",
  month: "This month", lastmonth: "Last month", year: "This year", pickmonth: "Select a month", custom: "Custom dates",
} as const;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (y: number, m: number, d: number) => iso(new Date(Date.UTC(y, m, d)));
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && iso(new Date(v)) === v;

export function parseFilters(sp: SP) {
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const range = (get("range") in RANGES ? get("range") : "30d") as keyof typeof RANGES;
  const now = today();
  const [y, m, d] = now.split("-").map(Number);
  let from = now, to = now;
  if (range === "yesterday") from = to = day(y, m - 1, d - 1);
  if (range === "7d") from = day(y, m - 1, d - 6);
  if (range === "30d") from = day(y, m - 1, d - 29);
  if (range === "month") from = day(y, m - 1, 1);
  if (range === "lastmonth") [from, to] = [day(y, m - 2, 1), day(y, m - 1, 0)];
  if (range === "year") from = day(y, 0, 1);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(get("month")) ? get("month") : now.slice(0, 7);
  if (range === "pickmonth") {
    const [py, pm] = month.split("-").map(Number);
    [from, to] = [day(py, pm - 1, 1), day(py, pm, 0)];
  }
  if (range === "custom") {
    from = isDate(get("from")) ? get("from") : now;
    to = isDate(get("to")) ? get("to") : now;
    if (from > to) [from, to] = [to, from];
  }
  const agent = /^[0-9a-f]{24}$/i.test(get("agent")) ? get("agent") : "";
  const direction = ["inbound", "outbound"].includes(get("direction")) ? get("direction") : "";
  const group = get("group") === "month" ? "month" : "day";
  const search = get("search").replace(/[^\d+]/g, "");
  const page = Math.max(1, Math.floor(Number(get("page"))) || 1);
  return { range, month, from, to, agent, direction, group, search, page };
}

export type Filters = ReturnType<typeof parseFilters>;

export function pageLink(f: Filters, page: number) {
  return "?" + new URLSearchParams({
    range: f.range, month: f.month, from: f.from, to: f.to, agent: f.agent,
    direction: f.direction, group: f.group, search: f.search, page: String(page),
  });
}
