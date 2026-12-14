import { ObjectId } from "mongodb";
import { agentRoute, e164, ownNumber, UserError } from "@/lib/api";
import { messages, numbersOf } from "@/lib/db";
import { env, telnyx } from "@/lib/telnyx";

export const GET = agentRoute(async (user) => {
  // agents only see their own messages
  const latest = await messages()
    .find({ agentId: new ObjectId(user.id) }, { projection: { direction: 1, fromNumber: 1, toNumber: 1, body: 1, status: 1, error: 1, createdAt: 1 } })
    .sort({ createdAt: -1 }).limit(500).toArray();
  return { numbers: await numbersOf(user.id), messages: latest.reverse() };
});

export const POST = agentRoute(async (user, req) => {
  const body = await req.json();
  const from = await ownNumber(user.id, body.from);
  const to = e164(body.to);
  const text = String(body.text ?? "").trim();
  if (!text || text.length > 1600) throw new UserError("Message must be 1 to 1600 characters");
  const _id = new ObjectId();
  await messages().insertOne({
    _id, agentId: new ObjectId(user.id), direction: "outbound", fromNumber: from, toNumber: to,
    body: text, media: [], status: "sending", error: null, createdAt: new Date(),
  });
  try {
    const res = await telnyx("/messages", "POST", {
      from, to, text, messaging_profile_id: env("TELNYX_MESSAGING_PROFILE_ID"),
    });
    await messages().updateOne({ _id }, { $set: { telnyxId: res.data.id, status: "queued" } });
  } catch (e: any) {
    await messages().updateOne({ _id }, { $set: { status: "sending_failed", error: e.message } });
    throw new UserError(e.message);
  }
  return { ok: true };
});
