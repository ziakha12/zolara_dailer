import { after } from "next/server";
import { webhookEvents } from "@/lib/db";
import { verifyWebhook } from "@/lib/telnyx";
import { handleEvent } from "@/lib/webhook-handlers";

export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWebhook(raw, req.headers.get("telnyx-signature-ed25519"), req.headers.get("telnyx-timestamp"))) {
    return new Response("invalid signature", { status: 401 });
  }
  const { data } = JSON.parse(raw);
  if (!data?.id || !data.event_type) return new Response("ok");

  const _id = String(data.id);
  const previous = await webhookEvents().findOneAndUpdate(
    { _id },
    { $setOnInsert: { eventType: data.event_type, payload: data, processed: false, error: null, receivedAt: new Date() } },
    { upsert: true, returnDocument: "before" },
  );
  if (previous?.processed) return new Response("ok");

  try {
    await handleEvent(data.event_type, data.payload, data.occurred_at ?? new Date().toISOString(), (job) => after(job));
    await webhookEvents().updateOne({ _id }, { $set: { processed: true, error: null } });
    return new Response("ok");
  } catch (e: any) {
    console.error("webhook", data.event_type, e);
    await webhookEvents().updateOne({ _id }, { $set: { error: String(e.message).slice(0, 500) } });
    return new Response("error", { status: 500 }); // Telnyx will retry
  }
}
