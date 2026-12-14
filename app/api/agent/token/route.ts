import { agentRoute, UserError } from "@/lib/api";
import { telnyx } from "@/lib/telnyx";

export const POST = agentRoute(async (user) => {
  if (!user.telnyxCredentialId) throw new UserError("No Telnyx credential exists for this agent");
  const token = await telnyx(`/telephony_credentials/${user.telnyxCredentialId}/token`, "POST");
  return { token: String(token).trim() };
});
