/** Read-only checks of the real Telnyx settings and of what has reached this app */
import { calls, numbers, recordings, users, webhookEvents } from "./db";
import { isOnline } from "./presence";
import { pushEnabled } from "./push";
import { telnyx, webhookUrl } from "./telnyx";

export type Check = { name: string; level: "ok" | "warn" | "fail"; detail: string };

const ENV = [
  "TELNYX_API_KEY", "TELNYX_PUBLIC_KEY", "TELNYX_CREDENTIAL_CONNECTION_ID",
  "TELNYX_VOICE_APP_ID", "TELNYX_MESSAGING_PROFILE_ID", "APP_URL",
];

const add = (list: Check[], name: string, good: boolean, okText: string, fix: string, level: "warn" | "fail" = "fail") =>
  list.push({ name, level: good ? "ok" : level, detail: good ? okText : fix });

async function section(list: Check[], name: string, run: () => Promise<void>) {
  try { await run(); } catch (e: any) { list.push({ name, level: "fail", detail: `Could not check: ${e.message}` }); }
}

function webhookChecks(list: Check[], where: string, d: any, expected: string) {
  add(list, `${where}: webhook URL`, d.webhook_event_url === expected, expected,
    `It is "${d.webhook_event_url || "empty"}". Set it to ${expected}`);
  add(list, `${where}: webhook API version`, String(d.webhook_api_version) === "2", "V2", "Change the webhook API version to V2");
  add(list, `${where}: outbound voice profile`, !!d.outbound?.outbound_voice_profile_id, "Selected",
    "Select an Outbound Voice Profile on the Outbound tab");
}

export async function settingsChecks() {
  const list: Check[] = [];
  const missing = ENV.filter((n) => !process.env[n]);
  add(list, ".env values", !missing.length, "All Telnyx values are filled in", `Missing: ${missing.join(", ")}`);
  if (missing.length) return list;

  add(list, "Notifications (VAPID keys)", pushEnabled(), "Configured",
    "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are missing in .env, so agents get no alerts outside the dialer tab. Create them with: npx web-push generate-vapid-keys", "warn");

  const expected = webhookUrl();
  add(list, "APP_URL format", /^https:\/\/[^/]+$/.test(process.env.APP_URL!), process.env.APP_URL!,
    "APP_URL must start with https:// and have no path and no slash at the end");

  await section(list, "Webhook address", async () => {
    // our route only accepts POST, so a GET that reaches it returns 405
    const res = await fetch(expected, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    add(list, "Webhook address is reachable", res.status === 405, "The public URL reaches this app",
      `Expected status 405 but got ${res.status}. Check that ngrok is running and APP_URL matches its address`);
  });

  await section(list, "SIP Connection", async () => {
    const d = (await telnyx(`/credential_connections/${process.env.TELNYX_CREDENTIAL_CONNECTION_ID}`)).data;
    add(list, "SIP Connection: active", d.active !== false, d.connection_name ?? "Active", "Turn the connection on");
    add(list, "SIP Connection: Receive SIP URI Calls", ["internal", "unrestricted"].includes(d.sip_uri_calling_preference),
      d.sip_uri_calling_preference,
      "It is disabled, so incoming calls cannot ring the agent's browser. In the Inbound settings, allow SIP URI calls from your own connections only (internal)");
    add(list, "SIP Connection: Park Outbound Calls", d.outbound?.call_parking_enabled === true, "On",
      "It is off. Turn on Park Outbound Calls, otherwise outbound calls bypass this app and are not recorded");
    webhookChecks(list, "SIP Connection", d, expected);
  });

  await section(list, "Voice API Application", async () => {
    const d = (await telnyx(`/call_control_applications/${process.env.TELNYX_VOICE_APP_ID}`)).data;
    add(list, "Voice App: active", d.active !== false, d.application_name ?? "Active", "Turn the application on");
    webhookChecks(list, "Voice App", d, expected);
  });

  const assigned = await numbers().find({ agentId: { $ne: null } }).limit(25).toArray();
  if (!assigned.length) list.push({ name: "Numbers", level: "fail", detail: "No number is assigned to an agent" });
  for (const n of assigned) {
    await section(list, n.number, async () => {
      const d = (await telnyx(`/phone_numbers/${n.telnyxId}/voice`)).data;
      add(list, `${n.number}: connection`, d.connection_id === process.env.TELNYX_VOICE_APP_ID, "Uses the Voice App",
        "This number is not on the Voice App. Assign it to the agent again on the Numbers page");
      add(list, `${n.number}: call forwarding`, !d.call_forwarding?.call_forwarding_enabled, "Off",
        "Call forwarding is on for this number. Turn it off", "warn");
      add(list, `${n.number}: Telnyx inbound recording`, !d.call_recording?.inbound_call_recording_enabled, "Off (this app records by itself)",
        "Turn off Inbound Call Recording on this number", "warn");
    });
  }
  return list;
}

export async function recentData() {
  const [events, eventCount, recs, lastCalls, agents] = await Promise.all([
    webhookEvents().find({}, { projection: { eventType: 1, processed: 1, error: 1, receivedAt: 1 } }).sort({ receivedAt: -1 }).limit(30).toArray(),
    webhookEvents().estimatedDocumentCount(),
    recordings().find({}, { projection: { status: 1, error: 1, startedAt: 1 } }).sort({ startedAt: -1 }).limit(10).toArray(),
    calls().find().sort({ startedAt: -1 }).limit(10).toArray(),
    users().find({ role: "agent", active: true }, { projection: { name: 1, presence: 1, lastSeenAt: 1 } }).toArray(),
  ]);
  return {
    events, eventCount, recs, lastCalls,
    agents: agents.map((a) => ({
      name: a.name, online: isOnline(a),
    })),
  };
}
