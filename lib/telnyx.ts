import { createPublicKey, verify } from "node:crypto";

const BASE = process.env.TELNYX_API_BASE || "https://api.telnyx.com/v2";

export function env(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set in .env`);
  return v;
}

export async function telnyx(path: string, method = "GET", body?: unknown): Promise<any> {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${env("TELNYX_API_KEY")}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json: any = text;
  try { json = JSON.parse(text); } catch { /* the token endpoint returns plain text */ }
  if (!res.ok) throw new Error(`Telnyx ${res.status}: ${json?.errors?.[0]?.detail || json?.errors?.[0]?.title || text.slice(0, 200)}`);
  return json;
}

export const callAction = (callControlId: string, action: string, body: object = {}) =>
  telnyx(`/calls/${encodeURIComponent(callControlId)}/actions/${action}`, "POST", body);

/** Ignore the error if the call has already ended */
export const hangup = (callControlId: string) =>
  callAction(callControlId, "hangup").catch((e) => console.warn("hangup:", e.message));

export const webhookUrl = () => `${env("APP_URL")}/api/webhooks/telnyx`;

/** Telnyx signs "timestamp|rawBody" with Ed25519 */
export function verifyWebhook(rawBody: string, signature: string | null, timestamp: string | null) {
  if (!signature || !timestamp) return false;
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300)) return false;
  try {
    const key = createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(env("TELNYX_PUBLIC_KEY"), "base64")]),
      format: "der", type: "spki",
    });
    return verify(null, Buffer.from(`${timestamp}|${rawBody}`), key, Buffer.from(signature, "base64"));
  } catch (e) {
    console.error("webhook verify:", e);
    return false;
  }
}
