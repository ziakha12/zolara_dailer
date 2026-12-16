/** Web Push: shows a notification on the agent's device even when the dialer tab is in the background or closed */
import { ObjectId } from "mongodb";
import * as webpush from "web-push";
import { pushSubscriptions } from "./db";

export type Alert = { title: string; body: string; tag: string; url?: string; requireInteraction?: boolean; kind?: "incoming" };

let ready: boolean | null = null;
function configure() {
  if (ready !== null) return ready;
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: key } = process.env;
  ready = !!pub && !!key;
  if (ready) webpush.setVapidDetails(process.env.VAPID_SUBJECT || `mailto:${process.env.ADMIN_EMAIL || "admin@example.com"}`, pub!, key!);
  return ready;
}

export const pushEnabled = () => configure();

/** Never throws: a failed notification must not break call handling */
export async function notifyAgent(agentId: ObjectId | string | null | undefined, alert: Alert, ttlSeconds = 60) {
  try {
    if (!agentId || !configure()) return;
    const subs = await pushSubscriptions().find({ userId: new ObjectId(String(agentId)) }).toArray();
    const payload = JSON.stringify({ url: "/agent", ...alert });
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: ttlSeconds, urgency: "high" });
      } catch (e: any) {
        // 404 / 410: the browser removed this subscription
        if (e?.statusCode === 404 || e?.statusCode === 410) await pushSubscriptions().deleteOne({ _id: s._id });
        else console.warn("push failed:", e?.statusCode ?? e?.message);
      }
    }));
  } catch (e: any) {
    console.warn("push failed:", e?.message);
  }
}
