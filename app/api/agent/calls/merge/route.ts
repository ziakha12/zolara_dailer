import { agentRoute } from "@/lib/api";
import { mergeCalls } from "@/lib/webhook-handlers";

/** Put the two calls I am on into one conference */
export const POST = agentRoute(async (user, req) => {
  const body = await req.json().catch(() => ({}));
  return mergeCalls(user.id, typeof body?.callId === "string" ? body.callId : undefined);
});
