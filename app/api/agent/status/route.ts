import { ObjectId } from "mongodb";
import { agentRoute } from "@/lib/api";
import { logActivity, users } from "@/lib/db";
import { tickQueue } from "@/lib/webhook-handlers";

/** The browser reports when it connects or loses the connection. Online stays on until logout. */
export const POST = agentRoute(async (user, req) => {
  const presence = (await req.json()).presence === "online" ? "online" : "offline";
  const old = await users().findOneAndUpdate(
    { _id: new ObjectId(user.id) }, { $set: { presence, lastSeenAt: new Date() } }, { returnDocument: "before" },
  );
  if (old?.presence !== presence) await logActivity(user.id, `agent_${presence}`);
  if (presence === "online") void tickQueue().catch(() => {}); // callers may be waiting for a free agent
  return { ok: true };
});
