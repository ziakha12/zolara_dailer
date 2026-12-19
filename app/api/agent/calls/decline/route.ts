import { agentRoute } from "@/lib/api";
import { declineCall } from "@/lib/webhook-handlers";

/** The agent pressed Reject on a ringing call */
export const POST = agentRoute(async (user, req) => {
  const body = await req.json().catch(() => ({}));
  await declineCall(user.id, typeof body?.callId === "string" ? body.callId : undefined);
  return { ok: true };
});
