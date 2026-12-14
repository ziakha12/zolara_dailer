import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { agentRoute, e164, ownNumber } from "@/lib/api";
import { calls } from "@/lib/db";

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

export const GET = agentRoute(async (user) => ({
  calls: await calls()
    .find({ $or: [{ agentId: new ObjectId(user.id) }, { ringedAgentIds: new ObjectId(user.id), direction: "inbound" }] }, { projection: { direction: 1, fromNumber: 1, toNumber: 1, status: 1, startedAt: 1 } })
    .sort({ startedAt: -1 }).limit(15).toArray(),
}));

/** A call that failed before reaching Telnyx */
export const PATCH = agentRoute(async (user, req) => {
  const { id } = await req.json();
  await calls().updateOne(
    { _id: String(id), agentId: new ObjectId(user.id), status: "initiating" },
    { $set: { status: "failed", hangupCause: "not_connected", endedAt: new Date() } },
  );
  return { ok: true };
});
