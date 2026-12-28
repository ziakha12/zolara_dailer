import { agentRoute } from "@/lib/api";
import { activeDispositions, pendingDisposition, setDisposition } from "@/lib/dispositions";

export const GET = agentRoute(async (user, req) => {
  const callId = new URL(req.url).searchParams.get("callId") ?? undefined;
  const [options, pending] = await Promise.all([activeDispositions(), pendingDisposition(user.id, callId)]);
  return { options: options.map((d) => ({ id: String(d._id), name: d.name, kind: d.kind })), pending };
});

/** Save the outcome (a listed one, or a typed one) and an optional note; or skip it */
export const POST = agentRoute(async (user, req) => {
  const b = await req.json().catch(() => ({}));
  return setDisposition(user.id, {
    callId: String(b.callId ?? ""), dispositionId: b.dispositionId ? String(b.dispositionId) : undefined,
    custom: b.custom ? String(b.custom) : undefined, note: b.note ? String(b.note) : undefined, skip: b.skip === true,
  });
});
