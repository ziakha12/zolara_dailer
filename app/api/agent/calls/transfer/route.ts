import { agentRoute } from "@/lib/api";
import { cancelTransfer, transferCall, transferInfo } from "@/lib/webhook-handlers";

/** Who can I hand the call to, and how is my transfer going */
export const GET = agentRoute(async (user) => transferInfo(user.id));

/** Hand the call I am on to a colleague */
export const POST = agentRoute(async (user, req) => {
  const body = await req.json().catch(() => ({}));
  return transferCall(user.id, String(body?.toAgentId ?? ""), typeof body?.callId === "string" ? body.callId : undefined);
});

/** Cancel a transfer that is still ringing */
export const DELETE = agentRoute(async (user) => {
  await cancelTransfer(user.id);
  return { ok: true };
});
