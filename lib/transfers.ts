import { calls } from "./db";

export async function transferChains(callIds: string[], names: Map<string, string>) {
  const out = new Map<string, string>();
  if (!callIds.length) return out;
  const rows = await calls()
    .find({ _id: { $in: callIds }, "transfers.0": { $exists: true } }, { projection: { transfers: 1 } })
    .toArray();
  for (const c of rows) {
    const t = c.transfers ?? [];
    out.set(c._id, [t[0].from, ...t.map((x) => x.to)].map((id) => names.get(String(id)) ?? "?").join(" → "));
  }
  return out;
}
