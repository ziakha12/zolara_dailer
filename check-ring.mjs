// Read-only: shows what happened to the latest incoming calls. Run: node --env-file=.env check-ring.mjs
import { MongoClient } from "mongodb";
const c = new MongoClient(process.env.MONGODB_URI);
await c.connect();
const db = c.db(process.env.MONGODB_DB);
const s = (x) => (x ? String(x).slice(-8) : "-");
const names = Object.fromEntries((await db.collection("users").find({}).toArray()).map((u) => [String(u._id), u.name]));
const recent = await db.collection("calls").find({ direction: "inbound" }).sort({ startedAt: -1 }).limit(12).toArray();
console.log("LAST 12 INCOMING CALLS (newest first, UTC time):");
for (const r of recent) console.log(" ", new Date(r.startedAt).toISOString().slice(0, 19).replace("T", " "), String(r._id).slice(0, 8), r.status, r.hangupCause || "-", "rung:", (r.ringedAgentIds || []).length, "from", r.fromNumber);
console.log("NOW (UTC):", new Date().toISOString().slice(0, 19).replace("T", " "));
const calls = recent.slice(0, 3);
for (const call of calls) {
  console.log("\n=== CALL", String(call._id), "status:", call.status, "cause:", call.hangupCause || "-", "queuedAt:", call.queuedAt ? "yes" : "no");
  console.log("declinedBy:", (call.declinedBy || []).map((x) => names[String(x)] || String(x)), "ringedAgentIds:", (call.ringedAgentIds || []).length);
  for (const e of call.ring || []) console.log("  ring:", String(e.agentId).slice(-6), "(" + (names[String(e.agentId)] || "?") + ")", e.state, "leg", s(e.legId), "sip", s(e.sipLegId));
  const evs = await db.collection("webhookEvents").find({ "payload.payload.call_session_id": call.callSessionId }).sort({ _id: 1 }).toArray().catch(() => []);
  for (const ev of evs) {
    const p = ev.payload?.payload || {};
    console.log("  ", new Date(ev.receivedAt || ev._id.getTimestamp()).toISOString().slice(11, 19), ev.eventType, "leg", s(p.call_control_id), p.hangup_cause || "", "processed:", !!ev.processed);
  }
}
console.log("\n=== AGENTS now");
for (const u of await db.collection("users").find({ role: "agent" }).toArray()) console.log(" ", u.name, "presence:", u.presence, "lastSeen:", u.lastSeenAt ? Math.round((Date.now() - new Date(u.lastSeenAt)) / 1000) + "s ago" : "never", "active:", u.active);
await c.close();
