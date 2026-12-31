import { calls } from "./db";

export async function transferChains(callIds: string[], names: Map<string, string>) {
  const out = new Map<string, string>();
  if (!callIds.length) return out;
  const rows = await calls()
    .find({ _id: { $in: callIds }, "transfers.0": { $exists: true } }, { projection: { transfers: 1 } })
    .toArray();
  for (const c of rows) {
    const t = c.transfers ?? [];
    const label = (x: { to: unknown; toNumber?: string | null; toName?: string | null }) =>
      x.toNumber ? `${x.toName ?? ""} ${x.toNumber}`.trim() : names.get(String(x.to)) ?? "?";
    out.set(c._id, [names.get(String(t[0].from)) ?? "?", ...t.map(label)].join(" → "));
  }
  return out;
}
