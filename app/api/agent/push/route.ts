import { ObjectId } from "mongodb";
import { agentRoute, UserError } from "@/lib/api";
import { pushSubscriptions } from "@/lib/db";
import { pushEnabled } from "@/lib/push";

/** Public key the browser needs to subscribe. Empty when the admin has not set up notifications. */
export const GET = agentRoute(async () => ({ publicKey: pushEnabled() ? process.env.VAPID_PUBLIC_KEY : null }));

/** Save this browser's push subscription */
export const POST = agentRoute(async (user, req) => {
  const b = await req.json();
  const endpoint = String(b?.endpoint ?? "");
  const p256dh = String(b?.keys?.p256dh ?? ""), auth = String(b?.keys?.auth ?? "");
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) throw new UserError("Invalid subscription");
  await pushSubscriptions().updateOne(
    { endpoint },
    { $set: { userId: new ObjectId(user.id), keys: { p256dh, auth }, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true },
  );
  return { ok: true };
});
