import { ObjectId } from "mongodb";
import { UserError } from "./errors";
import { calls, dispositions, type DispositionDoc, type DispositionKind } from "./db";

/** The list every new system starts with. The admin can hide, rename or add to it. */
export const DEFAULT_DISPOSITIONS: [string, DispositionKind][] = [
  ["Resolved", "positive"], ["Sale / Interested", "positive"],
  ["Callback requested", "neutral"], ["Follow-up needed", "neutral"], ["Information given", "neutral"], ["No answer / Voicemail", "neutral"],
  ["Not interested", "negative"], ["Wrong number", "negative"], ["Complaint", "negative"], ["Spam / Prank", "negative"],
];

/** All dispositions (creates the default list the first time) */
export async function allDispositions(): Promise<DispositionDoc[]> {
  if (!(await dispositions().estimatedDocumentCount())) {
    try {
      await dispositions().insertMany(DEFAULT_DISPOSITIONS.map(([name, kind], i) => ({ _id: new ObjectId(), name, kind, active: true, system: true, order: i, createdAt: new Date() })), { ordered: false });
    } catch { /* two requests seeded at the same moment */ }
  }
  return dispositions().find().sort({ order: 1, name: 1 }).toArray();
}
export const activeDispositions = async () => (await allDispositions()).filter((d) => d.active);

/** The agent's call that still needs a disposition: answered, finished in the last 30 minutes, not skipped */
export async function pendingDisposition(agentId: string, callId?: string) {
  const me = new ObjectId(agentId);
  const mine = { $or: [{ agentId: me }, { "transfers.from": me }] };
  const filter = callId
    ? { _id: callId, ...mine }
    : { ...mine, answeredAt: { $ne: null }, endedAt: { $gt: new Date(Date.now() - 30 * 60_000) }, disposition: null, dispositionSkipped: { $ne: true } };
  const c = await calls().findOne(filter, { sort: { endedAt: -1 } });
  if (!c || !c.answeredAt || !c.endedAt) return null;
  return {
    id: c._id, number: c.direction === "outbound" ? c.toNumber : c.fromNumber, direction: c.direction,
    seconds: c.durationSeconds, endedAt: c.endedAt, current: c.disposition ? { name: c.disposition.name, note: c.disposition.note } : null,
  };
}

export async function setDisposition(agentId: string, input: { callId: string; dispositionId?: string; custom?: string; note?: string; skip?: boolean }) {
  const me = new ObjectId(agentId);
  const call = await calls().findOne({ _id: input.callId, $or: [{ agentId: me }, { "transfers.from": me }] });
  if (!call || !call.answeredAt) throw new UserError("Call not found");
  if (!call.endedAt) throw new UserError("Finish the call first");
  if (input.skip) { await calls().updateOne({ _id: call._id, disposition: null }, { $set: { dispositionSkipped: true } }); return { ok: true }; }

  const note = String(input.note ?? "").trim().slice(0, 500);
  let name: string, kind: DispositionDoc["kind"] | "custom", id: ObjectId | null = null;
  if (input.dispositionId) {
    if (!ObjectId.isValid(input.dispositionId)) throw new UserError("Choose an outcome");
    const d = await dispositions().findOne({ _id: new ObjectId(input.dispositionId) });
    if (!d || !d.active) throw new UserError("That outcome is no longer available");
    ({ name, kind, _id: id } = d);
  } else {
    name = String(input.custom ?? "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 40) throw new UserError("Type an outcome of 2 to 40 characters");
    kind = "custom";
  }
  await calls().updateOne({ _id: call._id }, { $set: { disposition: { id, name, kind, note, custom: kind === "custom", by: me, at: new Date() } } });
  return { ok: true };
}

/** For the stats pages: how many calls ended with each outcome, and how many answered calls have none yet */
export async function dispositionBreakdown(filter: object) {
  const [rows, without] = await Promise.all([
    calls().aggregate<{ _id: { name: string; kind: string }; n: number }>([
      { $match: { $and: [filter, { "disposition.name": { $exists: true } }] } },
      { $group: { _id: { name: "$disposition.name", kind: "$disposition.kind" }, n: { $sum: 1 } } },
      { $sort: { n: -1 } },
    ]).toArray(),
    calls().countDocuments({ $and: [filter, { answeredAt: { $ne: null }, endedAt: { $ne: null }, disposition: null }] }),
  ]);
  return { rows: rows.map((r) => ({ name: r._id.name, kind: r._id.kind, n: r.n })), without };
}
