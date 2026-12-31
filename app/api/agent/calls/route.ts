import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { agentRoute, e164, ownNumber } from "@/lib/api";
import { calls, userNames } from "@/lib/db";

/** Before dialing: check the number and create the call record */
export const POST = agentRoute(async (user, req) => {
  const body = await req.json();
  const from = await ownNumber(user.id, body.from);
  const to = e164(body.to);
  const id = randomUUID();
  await calls().insertOne({
    _id: id, agentId: new ObjectId(user.id), direction: "outbound", fromNumber: from, toNumber: to,
    agentLegId: null, peerLegId: null, callSessionId: null, status: "initiating", hangupCause: null,
    startedAt: new Date(), answeredAt: null, endedAt: null, durationSeconds: 0,
  });
  return { id, from, to };
});

export const GET = agentRoute(async (user) => {
  const me = new ObjectId(user.id);
  const [rows, names] = await Promise.all([
    calls()
      .find({ $or: [{ agentId: me }, { "transfers.from": me }, { ringedAgentIds: me, direction: "inbound" }] }, { projection: { direction: 1, fromNumber: 1, toNumber: 1, status: 1, startedAt: 1, agentId: 1, transfers: 1, disposition: 1, answeredAt: 1, endedAt: 1 } })
      .sort({ startedAt: -1 }).limit(15).toArray(),
    userNames(),
  ]);
  return {
    calls: rows.map(({ transfers, agentId, answeredAt, endedAt, disposition, ...c }) => {
      const t = transfers ?? [];
      const sent = t.find((x) => String(x.from) === user.id);
      const got = t.find((x) => String(x.to) === user.id);
      const note = sent ? `Transferred to ${sent.toNumber ? `${sent.toName ?? ""} ${sent.toNumber}`.trim() : names.get(String(sent.to)) ?? "a colleague"}` : got ? `Transferred from ${names.get(String(got.from)) ?? "a colleague"}` : null;
      const mine = String(agentId) === user.id || !!sent;
      return { ...c, note, canWrapUp: mine && !!answeredAt && !!endedAt, disposition: disposition ? { name: disposition.name, kind: disposition.kind, note: disposition.note } : null };
    }),
  };
});

/** A call that failed before reaching Telnyx */
export const PATCH = agentRoute(async (user, req) => {
  const { id } = await req.json();
  await calls().updateOne(
    { _id: String(id), agentId: new ObjectId(user.id), status: "initiating" },
    { $set: { status: "failed", hangupCause: "not_connected", endedAt: new Date() } },
  );
  return { ok: true };
});
