import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { calls, messages, numbers, recordings, users, type CallDoc, type RingEntry } from "./db";
import { isOnline } from "./presence";
import { busyMap, reservedAgentIds } from "./team";
import { notifyAgent } from "./push";
import { callAction, env, hangup, telnyx } from "./telnyx";
import { saveRecordingAudio } from "./recordings";

type State = { callId: string; leg: "agent" | "peer"; a?: string };

export const encodeState = (s: State) => Buffer.from(JSON.stringify(s)).toString("base64");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeState(raw?: string): State | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(Buffer.from(raw, "base64").toString());
    return UUID.test(s.callId) ? s : null;
  } catch { return null; }
}

/** Find the call by client_state, otherwise by leg / session id. For ring-all calls it also says which agent the leg belongs to. */
async function findCall(p: any) {
  const state = decodeState(p.client_state);
  const legId: string | undefined = p.call_control_id || undefined;
  const entryOf = (call: CallDoc): RingEntry | undefined =>
    call.ring?.find((e) => (state?.a && String(e.agentId) === state.a) || (!!legId && (e.legId === legId || e.sipLegId === legId)));
  const result = (call: CallDoc, leg: State["leg"] | null) => {
    const entry = entryOf(call);
    return { call, leg, agent: entry ? String(entry.agentId) : null as string | null, entry };
  };
  if (state) {
    const call = await calls().findOne({ _id: state.callId });
    if (call) return result(call, state.leg);
  }
  // never query with an empty value, or documents holding null would match
  const byLeg = legId
    ? await calls().findOne({ $or: [{ agentLegId: legId }, { peerLegId: legId }, { sipLegId: legId }, { "ring.legId": legId }, { "ring.sipLegId": legId }] })
    : null;
  const call = byLeg ?? (p.call_session_id ? await calls().findOne({ callSessionId: String(p.call_session_id) }) : null);
  if (!call) return null;
  const isAgentLeg = !!legId && (call.agentLegId === legId || call.sipLegId === legId || !!call.ring?.some((e) => e.legId === legId || e.sipLegId === legId));
  const leg: State["leg"] | null = !legId ? null : isAgentLeg ? "agent" : call.peerLegId === legId ? "peer" : null;
  return result(call, leg);
}

/** A parked call coming from the agent's browser */
async function outboundParked(p: any) {
  // the browser sends callId, but from/to always come from the database
  const header = p.custom_headers?.find((h: any) => (h.name ?? h.header_name)?.toLowerCase() === "x-call-id")?.value;
  const callId = [p.client_state && Buffer.from(p.client_state, "base64").toString(), header].find((v) => v && UUID.test(v));
  const pending = callId ? await calls().findOne({ _id: callId, direction: "outbound" }) : null;
  const allowed = !!pending?.agentId
    && !!(await users().findOne({ _id: pending.agentId, active: true }))
    && !!(await numbers().findOne({ number: pending.fromNumber, agentId: pending.agentId }));
  // single atomic update: a prepared call can claim only one parked leg
  const call = pending && allowed
    ? await calls().findOneAndUpdate(
        {
          _id: pending._id, status: { $in: ["initiating", "dialing"] }, agentLegId: { $in: [null, p.call_control_id] },
          startedAt: { $gt: new Date(Date.now() - 120_000) },
        },
        { $set: { agentLegId: p.call_control_id, callSessionId: p.call_session_id ?? null, status: "dialing" } },
        { returnDocument: "after" },
      )
    : null;
  if (!call) return hangup(p.call_control_id);

  try {
    const res = await telnyx("/calls", "POST", {
      connection_id: env("TELNYX_VOICE_APP_ID"),
      to: call.toNumber,
      from: call.fromNumber,
      link_to: p.call_control_id,
      bridge_on_answer: true,
      record: "record-from-answer",
      record_channels: "dual",
      record_format: "mp3",
      timeout_secs: 45,
      client_state: encodeState({ callId: call._id, leg: "peer" }),
      command_id: `dial-${call._id}`,
    });
    const peer = res?.data?.call_control_id;
    if (peer) {
      const row = await setLeg(call._id, "peerLegId", peer);
      if (row?.endedAt) await hangup(peer); // the agent hung up in the meantime
    }
  } catch (e: any) {
    await calls().updateOne({ _id: call._id }, { $set: { status: "failed", hangupCause: String(e.message).slice(0, 300), endedAt: new Date() } });
    await hangup(p.call_control_id);
  }
}

/** Write a leg ID only if none is stored yet */
const setLeg = (callId: string, field: "agentLegId" | "peerLegId", legId: string) =>
  calls().findOneAndUpdate({ _id: callId }, [{ $set: { [field]: { $ifNull: [`$${field}`, { $literal: legId }] } } }], { returnDocument: "after" });

/** Ring-all: every online agent who is not already on a call gets the call. The first one to accept takes it. */
async function inboundNew(p: any) {
  const number = await numbers().findOne({ number: String(p.to) });
  if (!number) return; // not one of our numbers
  const [busy, reserved] = await Promise.all([busyMap(), reservedAgentIds()]);
  const everyone = (await users().find({ role: "agent", active: true, sipUsername: { $nin: [null, ""] } }).toArray()).filter(isOnline);
  // Some callers' phones/carriers dial again straight after a reject. An agent who just rejected this caller is not rung again for a short while.
  const blockSecs = Number(process.env.REDIAL_BLOCK_SECS ?? 60);
  const recent = blockSecs > 0
    ? await calls().find({ direction: "inbound", fromNumber: String(p.from), startedAt: { $gt: new Date(Date.now() - blockSecs * 1000) }, "declinedBy.0": { $exists: true } }).toArray()
    : [];
  const snoozed = new Set(recent.flatMap((c) => (c.declinedBy ?? []).map(String)));
  const online = everyone.filter((a) => !snoozed.has(String(a._id)));
  const allSnoozed = everyone.length > 0 && !online.length;
  const agents = online.filter((a) => !busy.has(String(a._id)) && !reserved.has(String(a._id)));
  // everybody is online but busy: the caller waits in the queue instead of being turned away
  const queue = !agents.length && online.length > 0;
  const ring: RingEntry[] = agents.map((a) => ({ agentId: a._id, sipUsername: a.sipUsername!, legId: null, sipLegId: null, state: "ringing" }));
  const fresh: Omit<CallDoc, "inboundLegId"> = {
    _id: randomUUID(), agentId: null, direction: "inbound", fromNumber: String(p.from), toNumber: String(p.to),
    agentLegId: null, peerLegId: p.call_control_id, callSessionId: p.call_session_id ?? null, status: queue ? "queued" : "ringing",
    ring, ringedAgentIds: (queue ? online : agents).map((a) => a._id),
    ...(queue ? { queuedAt: new Date(), callerAnswered: false, retryAt: null } : {}),
    hangupCause: null, startedAt: new Date(), answeredAt: null, endedAt: null, durationSeconds: 0,
  };
  // inboundLegId is unique: a redelivered webhook does not create a second call
  const before = await calls().findOneAndUpdate(
    { inboundLegId: String(p.call_control_id) }, { $setOnInsert: fresh }, { upsert: true, returnDocument: "before" },
  );
  // Telnyx sends a webhook again when it thinks we were too slow. That must never ring the agents a second time.
  if (before) return;
  const call = (await calls().findOne({ inboundLegId: String(p.call_control_id) }))!;
  if (call.endedAt) return;
  if (call.queuedAt) return holdCaller(call);
  if (!call.ring?.length) {
    await endMissed(call._id, allSnoozed ? "redial_blocked" : "no_agent_available", !allSnoozed);
    return;
  }
  // alert the agents' devices too, in case the dialer tab is in the background or closed
  for (const e of call.ring) void notifyAgent(e.agentId, { title: "Incoming call", body: String(p.from), tag: "call", requireInteraction: true, kind: "incoming" }, 30);
  await Promise.all(call.ring.map((e) => ringAgent(call, e)));
}

const holdMessage = (position: number) =>
  `All of our agents are busy right now. You are number ${position} in the queue. Please stay on the line. The next available agent will answer your call.`;

/** 1 = next to be answered */
const queuePosition = async (call: CallDoc) =>
  1 + (await calls().countDocuments({ queuedAt: { $ne: null, $lt: call.queuedAt! }, endedAt: null, agentId: null, _id: { $ne: call._id } }));

/** Queue: answer the caller so they are not cut off, then tell them to wait. Hold music follows when the message ends. */
async function holdCaller(call: CallDoc) {
  await callAction(call.peerLegId!, "answer", { client_state: encodeState({ callId: call._id, leg: "peer" }), command_id: `answer-${call._id}` });
  await calls().updateOne({ _id: call._id }, { $set: { callerAnswered: true } });
}

const speakToCaller = async (call: CallDoc) =>
  callAction(call.peerLegId!, "speak", {
    payload: holdMessage(await queuePosition(call)), voice: "female", language: "en-US",
    client_state: encodeState({ callId: call._id, leg: "peer" }), command_id: `speak-${call._id}`,
  });

const playHoldMusic = (call: CallDoc) =>
  callAction(call.peerLegId!, "playback_start", {
    audio_url: `${env("APP_URL")}/hold.mp3`, loop: "infinity", overlay: false,
    client_state: encodeState({ callId: call._id, leg: "peer" }), command_id: `hold-${call._id}`,
  });

/** A waiting caller gave up or waited too long */
async function endQueued(callId: string, cause: string) {
  const done = await calls().findOneAndUpdate(
    { _id: callId, endedAt: null, agentId: null },
    { $set: { status: "missed", hangupCause: cause, endedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!done) return;
  await Promise.all((done.ringedAgentIds ?? []).map((id) => notifyAgent(id, { title: "Missed call", body: done.fromNumber, tag: "call" }, 86400)));
  await hangupRing(done);
  if (done.peerLegId) await hangup(done.peerLegId);
}

/**
 * Hand waiting callers to agents who are free. Runs every few seconds, when a call ends and when an agent comes online.
 * The oldest caller is served first; a caller is rung on every free agent, like a normal incoming call.
 */
export async function tickQueue() {
  const waiting = await calls().find({ queuedAt: { $ne: null }, endedAt: null, agentId: null }).sort({ queuedAt: 1 }).toArray();
  if (!waiting.length) return;
  const maxWait = Number(process.env.QUEUE_MAX_WAIT_SECS ?? 300) * 1000;
  const now = Date.now();
  const alive: CallDoc[] = [];
  for (const c of waiting) {
    if (now - c.queuedAt!.getTime() > maxWait) await endQueued(c._id, "queue_timeout");
    else alive.push(c);
  }
  const online = (await users().find({ role: "agent", active: true, sipUsername: { $nin: [null, ""] } }).toArray()).filter(isOnline);
  const waitingFor: CallDoc[] = [];
  for (const c of alive) {
    if (!c.callerAnswered || c.ring?.length) continue;
    const declined = new Set((c.declinedBy ?? []).map(String));
    // everybody who is online has already pressed Reject (or nobody is online): stop waiting
    if (!online.length || online.every((a) => declined.has(String(a._id)))) await endQueued(c._id, online.length ? "all_declined" : "no_agent_available");
    else if (!c.retryAt || c.retryAt.getTime() <= now) waitingFor.push(c);
  }
  if (!waitingFor.length) return;
  const [busy, reserved] = await Promise.all([busyMap(), reservedAgentIds()]);
  const free = online.filter((a) => !busy.has(String(a._id)) && !reserved.has(String(a._id)));
  for (const c of waitingFor) {
    const declined = new Set((c.declinedBy ?? []).map(String));
    const agents = free.filter((a) => !declined.has(String(a._id)));
    if (!agents.length) continue;
    for (const a of agents) free.splice(free.indexOf(a), 1); // every free agent who did not decline rings for this caller
    const ring: RingEntry[] = agents.map((a) => ({ agentId: a._id, sipUsername: a.sipUsername!, legId: null, sipLegId: null, state: "ringing" }));
    const call = await calls().findOneAndUpdate(
      { _id: c._id, endedAt: null, agentId: null, "ring.0": { $exists: false } }, // only one tick can take this caller
      { $set: { ring, retryAt: null }, $addToSet: { ringedAgentIds: { $each: agents.map((a) => a._id) } } },
      { returnDocument: "after" },
    );
    if (!call) continue;
    for (const e of ring) void notifyAgent(e.agentId, { title: "Incoming call", body: call.fromNumber, tag: "call", requireInteraction: true, kind: "incoming" }, 30);
    await Promise.all(ring.map((e) => ringAgent(call, e)));
  }
}

/** Nobody is left to answer: reject the caller and tell the agents who were rung (or everyone, if nobody could be) */
async function endMissed(callId: string, cause: string, tellEveryone = false) {
  const done = await calls().findOneAndUpdate(
    { _id: callId, endedAt: null, answeredAt: null, agentId: null },
    { $set: { status: "missed", hangupCause: cause, endedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!done) return;
  const who = tellEveryone ? (await users().find({ role: "agent", active: true }, { projection: { _id: 1 } }).toArray()).map((u) => u._id) : done.ringedAgentIds ?? [];
  await Promise.all(who.map((id) => notifyAgent(id, { title: "Missed call", body: done.fromNumber, tag: "call" }, 86400)));
  await reject(done.peerLegId!);
}

/** One agent will not answer (declined, timed out or could not be rung). If that was the last one, the call is missed. */
async function entryDone(callId: string, agentId: string, state: "declined" | "timeout") {
  // an agent who pressed Reject is never rung again for this call
  if (state === "declined") await calls().updateOne({ _id: callId }, { $addToSet: { declinedBy: new ObjectId(agentId) } });
  await calls().updateOne(
    { _id: callId, ring: { $elemMatch: { agentId: new ObjectId(agentId), state: "ringing" } } },
    { $set: { "ring.$.state": state } },
  );
  const c = await calls().findOne({ _id: callId });
  if (c && !c.endedAt && !c.agentId && !c.ring?.some((e) => e.state === "ringing")) {
    // a queued caller goes back to waiting; everyone else is told the call was missed
    if (c.queuedAt) await calls().updateOne({ _id: callId, agentId: null, endedAt: null }, { $set: { ring: [], retryAt: new Date(Date.now() + 8000) } });
    else await endMissed(callId, state === "timeout" ? "no_answer" : "all_declined");
  }
}

/** Ring one agent's browser. The caller is NOT answered yet, so they keep hearing ringing. */
async function ringAgent(call: CallDoc, e: RingEntry) {
  try {
    const res = await telnyx("/calls", "POST", {
      connection_id: env("TELNYX_VOICE_APP_ID"),
      to: `sip:${e.sipUsername}@sip.telnyx.com`,
      from: call.toNumber, // bridge_intent makes Telnyx replace this with the caller's number
      link_to: call.peerLegId,
      bridge_intent: true,
      custom_headers: [
        { name: "X-Caller", value: call.fromNumber }, { name: "X-Call-Id", value: call._id }, { name: "X-Agent", value: e.sipUsername },
      ],
      timeout_secs: 30,
      client_state: encodeState({ callId: call._id, leg: "agent", a: String(e.agentId) }),
      command_id: `ring-${call._id}-${e.agentId}`,
    });
    const leg = res?.data?.call_control_id;
    if (leg) {
      const row = await setRingLeg(call._id, String(e.agentId), "legId", leg);
      if (row?.endedAt || (row?.agentId && String(row.agentId) !== String(e.agentId))) await hangup(leg); // call already over or taken
    }
  } catch (err: any) {
    console.warn("ring failed:", err.message);
    await entryDone(call._id, String(e.agentId), "declined");
  }
}

/** Save a leg ID on one agent's ring entry, only if none is stored yet */
const setRingLeg = (callId: string, agentId: string, field: "legId" | "sipLegId", legId: string) =>
  calls().findOneAndUpdate(
    { _id: callId, ring: { $elemMatch: { agentId: new ObjectId(agentId), [field]: null } } },
    { $set: { [`ring.$.${field}`]: legId } },
    { returnDocument: "after" },
  ).then(async (r) => r ?? calls().findOne({ _id: callId }));

/**
 * When an agent's browser rings, Telnyx also reports that leg through the SIP Connection, with its own
 * ID and without our client_state. Accept and hang-up arrive on this leg, so link it to the agent's ring entry.
 */
async function linkSipLeg(p: any) {
  const waiting = await calls().find({
    direction: "inbound", endedAt: null, startedAt: { $gt: new Date(Date.now() - 90_000) },
    ring: { $elemMatch: { sipLegId: null } },
  }).sort({ startedAt: -1 }).toArray();
  if (!waiting.length) return;

  const header = (name: string) =>
    p.custom_headers?.find((h: any) => (h.name ?? h.header_name)?.toLowerCase() === name)?.value as string | undefined;
  const to = String(p.to ?? "");
  const options = waiting.flatMap((c) => (c.ring ?? []).filter((e) => !e.sipLegId).map((e) => ({ c, e })));
  const byHeader = header("x-agent");
  const named = options.filter(({ e }) => (byHeader && e.sipUsername === byHeader) || to.includes(`${e.sipUsername}@`) || to === e.sipUsername);
  const pool = named.length ? named : options.length === 1 ? options : [];
  const pick = pool.find(({ c }) => c._id === header("x-call-id"))
    ?? pool.find(({ c }) => !!p.call_session_id && c.callSessionId === p.call_session_id)
    ?? pool[0]; // newest ringing call for that agent
  if (!pick) { console.warn("ring: could not tell which agent this leg belongs to", p.call_control_id); return; } // do not fail the webhook: Telnyx would keep retrying it
  await setRingLeg(pick.c._id, String(pick.e.agentId), "sipLegId", String(p.call_control_id));
}

/** End a call that has not been answered yet */
const reject = (callControlId: string) =>
  callAction(callControlId, "reject", { cause: "CALL_REJECTED" }).catch(() => hangup(callControlId));

/** Seconds between two times (computed inside the database, atomically) */
const seconds = (end: unknown, start: unknown) => ({ $max: [0, { $toInt: { $round: [{ $divide: [{ $subtract: [end, start] }, 1000] }, 0] } }] });
const isNull = (field: string) => ({ $eq: [field, null] });

async function onAnswered(p: any, at: string) {
  const found = await findCall(p);
  if (!found?.leg) return;
  const { call, leg } = found;

  if (call.direction === "inbound" && leg === "peer") {
    if (call.queuedAt && !call.agentId && !call.endedAt) return speakToCaller(call); // waiting in the queue
    // both sides are now answered: connect them, then start recording
    if (call.endedAt || !call.agentLegId) return;
    const client_state = encodeState({ callId: call._id, leg: "peer" });
    await callAction(p.call_control_id, "bridge", { call_control_id: call.agentLegId, client_state, command_id: `bridge-${call._id}` });
    await callAction(p.call_control_id, "record_start", { format: "mp3", channels: "dual", client_state, command_id: `record-${call._id}` });
    return;
  }
  if (call.direction === "inbound" && leg === "agent") {
    if (call.endedAt) return hangup(p.call_control_id);
    const agent = found.agent ?? (call.ring?.length === 1 ? String(call.ring[0].agentId) : null);
    if (!agent) { console.warn("ring: could not tell which agent answered", p.call_control_id); return; }
    // the first agent to accept wins; this single atomic update lets only one of them through
    const won = await calls().findOneAndUpdate(
      { _id: call._id, endedAt: null, agentId: null, ring: { $elemMatch: { agentId: new ObjectId(agent) } } },
      { $set: { agentId: new ObjectId(agent), agentLegId: found.entry?.legId ?? p.call_control_id, "ring.$[w].state": "won" } },
      { arrayFilters: [{ "w.agentId": new ObjectId(agent) }], returnDocument: "after" },
    );
    const row = won ?? (await calls().findOne({ _id: call._id }));
    if (!row || row.endedAt || String(row.agentId) !== agent) return hangup(p.call_control_id); // somebody else was first
    if (won) await takeCall(row, agent);
  }
  // talk time starts when the customer (outbound) or the agent (inbound) answers
  if ((call.direction === "outbound" && leg === "peer") || (call.direction === "inbound" && leg === "agent")) {
    const time = new Date(at);
    await calls().updateOne({ _id: call._id }, [{
      $set: {
        answeredAt: { $ifNull: ["$answeredAt", time] },
        status: { $cond: [isNull("$endedAt"), "answered", "completed"] },
        durationSeconds: { $cond: [isNull("$endedAt"), 0, seconds("$endedAt", time)] },
      },
    }]);
  }
}

/** An agent won the call: stop everybody else's phone, then answer the caller */
async function takeCall(call: CallDoc, winner: string) {
  const others = (call.ring ?? []).filter((e) => String(e.agentId) !== winner);
  await calls().updateOne({ _id: call._id }, { $set: { "ring.$[o].state": "cancelled" } }, { arrayFilters: [{ "o.agentId": { $ne: new ObjectId(winner) }, "o.state": "ringing" }] });
  const name = (await users().findOne({ _id: new ObjectId(winner) }))?.name ?? "another agent";
  for (const e of others) void notifyAgent(e.agentId, { title: "Call answered", body: `${name} took the call from ${call.fromNumber}`, tag: "call" }, 60);
  await Promise.all(others.flatMap((e) => [e.legId, e.sipLegId]).filter((id): id is string => !!id).map(hangup));
  if (call.callerAnswered) {
    // a queued caller is already answered and on hold: stop the music and connect them straight away
    const client_state = encodeState({ callId: call._id, leg: "peer" });
    await callAction(call.peerLegId!, "playback_stop", {}).catch(() => {});
    await callAction(call.peerLegId!, "bridge", { call_control_id: call.agentLegId, client_state, command_id: `bridge-${call._id}` });
    await callAction(call.peerLegId!, "record_start", { format: "mp3", channels: "dual", client_state, command_id: `record-${call._id}` });
    return;
  }
  await callAction(call.peerLegId!, "answer", {
    client_state: encodeState({ callId: call._id, leg: "peer" }),
    command_id: `answer-${call._id}`,
  });
}

/** Hang up every leg that is still ringing an agent (optionally except one agent's) */
const hangupRing = (call: CallDoc, except?: string | null) =>
  Promise.all((call.ring ?? []).filter((e) => String(e.agentId) !== except).flatMap((e) => [e.legId, e.sipLegId]).filter((id): id is string => !!id).map(hangup));

async function onInboundHangup(p: any, found: NonNullable<Awaited<ReturnType<typeof findCall>>>, at: string) {
  const { call, leg } = found;
  const cause = String(p.hangup_cause ?? "");
  if (leg === "agent") {
    const agent = found.agent ?? (call.ring?.length === 1 ? String(call.ring[0].agentId) : null);
    if (!call.agentId) {
      // nobody has taken the call yet: this agent declined, timed out, or the dial failed
      if (call.endedAt || !agent) return;
      return entryDone(call._id, agent, ["timeout", "no_answer"].includes(cause) ? "timeout" : "declined");
    }
    // somebody else won: this is just their phone being stopped
    if (agent && String(call.agentId) !== agent) return;
  }
  const time = new Date(at);
  await calls().updateOne({ _id: call._id, endedAt: null }, [{
    $set: {
      endedAt: time,
      hangupCause: { $literal: cause ? cause + (cause !== "normal_clearing" && p.sip_hangup_cause ? ` (SIP ${p.sip_hangup_cause})` : "") : null },
      durationSeconds: { $cond: [isNull("$answeredAt"), 0, seconds(time, "$answeredAt")] },
      status: { $cond: [isNull("$answeredAt"), "missed", "completed"] },
    },
  }]);
  const row = (await calls().findOne({ _id: call._id }))!;
  if (row.status === "missed" && !call.endedAt)
    await Promise.all((row.ringedAgentIds ?? []).map((id) => notifyAgent(id, { title: "Missed call", body: row.fromNumber, tag: "call" }, 86400)));
  // the caller hung up while it was still ringing: stop all phones. Otherwise end the other side.
  if (leg === "peer") await hangupRing(row);
  else if (row.peerLegId) await hangup(row.peerLegId);
  void tickQueue().catch(() => {}); // an agent may be free now
}

async function onHangup(p: any, at: string) {
  const found = await findCall(p);
  if (!found?.leg) return;
  if (found.call.direction === "inbound") return onInboundHangup(p, found, at);
  const { call, leg } = found;
  const time = new Date(at);
  const cause = String(p.hangup_cause ?? "");
  const unanswered =
    ["user_busy", "busy"].includes(cause) ? "busy"
    : ["timeout", "no_answer"].includes(cause) ? "no_answer"
    : cause === "originator_cancel" || leg === "agent" ? "cancelled"
    : "failed";
  await calls().updateOne({ _id: call._id, endedAt: null }, [{
    $set: {
      endedAt: time,
      hangupCause: { $literal: cause ? cause + (cause !== "normal_clearing" && p.sip_hangup_cause ? ` (SIP ${p.sip_hangup_cause})` : "") : null },
      durationSeconds: { $cond: [isNull("$answeredAt"), 0, seconds(time, "$answeredAt")] },
      status: { $cond: [isNull("$answeredAt"), unanswered, "completed"] },
    },
  }]);
  const row = await calls().findOne({ _id: call._id });
  const other = leg === "agent" ? row?.peerLegId : row?.agentLegId;
  if (other) await hangup(other);
  void tickQueue().catch(() => {}); // an agent may be free now
}

async function onRecording(p: any, later: (job: () => Promise<void>) => void) {
  // this app always records in MP3. A WAV-only recording is an extra one made by a Telnyx portal setting.
  const mp3 = p.recording_urls?.mp3 ?? p.public_recording_urls?.mp3;
  if (!mp3 && (p.recording_urls?.wav || p.format === "wav")) return;
  const found = await findCall(p);
  if (!found) throw new Error("No matching call for this recording");
  const { call } = found;
  const url = p.recording_urls?.mp3 ?? p.public_recording_urls?.mp3 ?? null;
  const telnyxRecordingId = String(p.recording_id ?? `${p.call_leg_id}-${p.recording_started_at}`);
  const durationSeconds = Math.max(0, Math.round((Date.parse(p.recording_ended_at) - Date.parse(p.recording_started_at)) / 1000) || 0);
  const rec = (await recordings().findOneAndUpdate(
    { telnyxRecordingId },
    {
      $set: { sourceUrl: url },
      $setOnInsert: {
        callId: call._id, durationSeconds, status: "pending", error: null, sizeBytes: null, fileId: null,
        agentId: call.agentId, direction: call.direction, fromNumber: call.fromNumber, toNumber: call.toNumber, startedAt: call.startedAt,
      },
    },
    { upsert: true, returnDocument: "after" },
  ))!;
  later(() => saveRecordingAudio(rec._id));
}

const FINAL = ["delivered", "delivery_failed", "sending_failed", "delivery_unconfirmed"];

async function onMessage(type: string, p: any) {
  if (type === "message.received") {
    for (const to of p.to ?? []) {
      const n = await numbers().findOne({ number: String(to.phone_number) });
      if (!n) continue;
      const saved = await messages().updateOne(
        { telnyxId: String(p.id) },
        {
          $setOnInsert: {
            _id: new ObjectId(), agentId: n.agentId, direction: "inbound", fromNumber: p.from.phone_number, toNumber: to.phone_number,
            body: p.text ?? "", media: p.media ?? [], status: "received", error: null, createdAt: new Date(),
          },
        },
        { upsert: true },
      );
      if (saved.upsertedCount && n.agentId)
        await notifyAgent(n.agentId, { title: `Message from ${p.from.phone_number}`, body: String(p.text || "Media message").slice(0, 120), tag: `msg-${p.from.phone_number}` }, 86400);
    }
    return;
  }
  const status = p.to?.[0]?.status;
  if (status) {
    // a late "sent" event must not overwrite a final status
    await messages().updateOne(
      { telnyxId: String(p.id), ...(type === "message.finalized" ? {} : { status: { $nin: FINAL } }) },
      { $set: { status, error: p.errors?.[0]?.detail ?? null } },
    );
  }
}

export async function handleEvent(type: string, p: any, at: string, later: (job: () => Promise<void>) => void) {
  if (type === "call.initiated") {
    const state = decodeState(p.client_state);
    if (state) {
      // a leg we created: save its ID so the other side can hang it up
      if (state.a) {
        const row = await setRingLeg(state.callId, state.a, "legId", p.call_control_id);
        if (row?.endedAt || (row?.agentId && String(row.agentId) !== state.a)) await hangup(p.call_control_id);
        return;
      }
      const row = await setLeg(state.callId, state.leg === "agent" ? "agentLegId" : "peerLegId", p.call_control_id);
      if (row?.endedAt) await hangup(p.call_control_id);
      return;
    }
    if (p.state === "parked" && p.connection_id === env("TELNYX_CREDENTIAL_CONNECTION_ID") && p.direction === "outgoing") return outboundParked(p);
    if (p.direction === "incoming" && p.connection_id === env("TELNYX_VOICE_APP_ID")) return inboundNew(p);
    if (p.direction === "incoming" && p.connection_id === env("TELNYX_CREDENTIAL_CONNECTION_ID")) return linkSipLeg(p);
    return;
  }
  if (type === "call.answered") return onAnswered(p, at);
  if (type === "call.hangup") return onHangup(p, at);
  if (type === "call.speak.ended") {
    const found = await findCall(p);
    if (found?.leg === "peer" && found.call.queuedAt && !found.call.agentId && !found.call.endedAt) await playHoldMusic(found.call);
    return;
  }
  if (type === "call.recording.saved") return onRecording(p, later);
  if (type.startsWith("message.")) return onMessage(type, p);
}

/**
 * The agent pressed Reject in the browser. Do not wait for Telnyx to report it: end this agent's legs
 * ourselves, remember the refusal, and release the caller if nobody else is left to ring.
 */
export async function declineCall(agentId: string, callId?: string) {
  const me = new ObjectId(agentId);
  const rows = await calls().find({
    ...(callId ? { _id: callId } : {}), direction: "inbound", endedAt: null, agentId: null,
    ring: { $elemMatch: { agentId: me, state: "ringing" } },
  }).toArray();
  for (const c of rows) {
    const e = c.ring!.find((x) => String(x.agentId) === agentId)!;
    await Promise.all([e.legId, e.sipLegId].filter((id): id is string => !!id).map(hangup));
    await entryDone(c._id, agentId, "declined");
  }
}
