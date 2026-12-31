import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { calls, messages, numbers, recordings, transferContacts, users, type CallDoc, type RingEntry } from "./db";
import { UserError } from "./errors";
import { isOnline } from "./presence";
import { busyMap, callWaitingOn, MAX_LINES, reservedAgentIds, teamStatus } from "./team";
import { notifyAgent } from "./push";
import { callAction, env, hangup, telnyx } from "./telnyx";
import { saveRecordingAudio } from "./recordings";

type State = { callId: string; leg: "agent" | "peer" | "transfer"; a?: string };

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
    ? await calls().findOne({ $or: [{ agentLegId: legId }, { peerLegId: legId }, { sipLegId: legId }, { "ring.legId": legId }, { "ring.sipLegId": legId }, { "transfer.legId": legId }, { "transfer.sipLegId": legId }] })
    : null;
  const call = byLeg ?? (p.call_session_id ? await calls().findOne({ callSessionId: String(p.call_session_id) }) : null);
  if (!call) return null;
  const isAgentLeg = !!legId && (call.agentLegId === legId || call.sipLegId === legId || !!call.ring?.some((e) => e.legId === legId || e.sipLegId === legId));
  const isTransferLeg = !!legId && (call.transfer?.legId === legId || call.transfer?.sipLegId === legId);
  const leg: State["leg"] | null = !legId ? null : isTransferLeg ? "transfer" : isAgentLeg ? "agent" : call.peerLegId === legId ? "peer" : null;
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
  const notReserved = online.filter((a) => !reserved.has(String(a._id)));
  const freeNow = notReserved.filter((a) => !busy.has(String(a._id)));
  // call waiting: nobody is free, so ring the agents who are on exactly one call
  const waitingOk = notReserved.filter((a) => (busy.get(String(a._id))?.lines ?? 0) === MAX_LINES - 1);
  const agents = freeNow.length ? freeNow : callWaitingOn() ? waitingOk : [];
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
  await sweepTransfers().catch(() => {});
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
  // call waiting: agents on exactly one call can take a waiting caller when nobody is free
  const oneLine = callWaitingOn() ? online.filter((a) => (busy.get(String(a._id))?.lines ?? 0) === MAX_LINES - 1 && !reserved.has(String(a._id))) : [];
  for (const c of waitingFor) {
    const declined = new Set((c.declinedBy ?? []).map(String));
    let pool = free.filter((a) => !declined.has(String(a._id)));
    if (!pool.length) pool = oneLine.filter((a) => !declined.has(String(a._id)));
    const agents = pool;
    if (!agents.length) continue;
    for (const a of agents) { // every agent who did not decline rings for this caller, and is not offered a second caller in the same round
      const i = free.indexOf(a); if (i >= 0) free.splice(i, 1);
      const j = oneLine.indexOf(a); if (j >= 0) oneLine.splice(j, 1);
    }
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
  const hdr = (name: string) =>
    p.custom_headers?.find((h: any) => (h.name ?? h.header_name)?.toLowerCase() === name)?.value as string | undefined;
  // the colleague's browser leg of a call transfer
  const xfers = await calls().find({ "transfer.state": "ringing", "transfer.sipLegId": null, endedAt: null, "transfer.startedAt": { $gt: new Date(Date.now() - 90_000) } }).toArray();
  const xto = String(p.to ?? "");
  const xfer = xfers.find((c) => c._id === hdr("x-call-id")) ?? xfers.find((c) => xto.includes(`${c.transfer!.sipUsername}@`) || hdr("x-agent") === c.transfer!.sipUsername);
  if (xfer) { await calls().updateOne({ _id: xfer._id, "transfer.sipLegId": null }, { $set: { "transfer.sipLegId": String(p.call_control_id) } }); return; }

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
  if (leg === "transfer") return completeTransfer(call, p);

  if (call.direction === "inbound" && leg === "peer") {
    if (call.queuedAt && !call.agentId && !call.endedAt) return speakToCaller(call); // waiting in the queue
    // both sides are now answered: connect them, then start recording
    if (call.endedAt || !call.agentLegId) return;
    const client_state = encodeState({ callId: call._id, leg: "peer" });
    await callAction(p.call_control_id, "bridge", { call_control_id: call.agentLegId, park_after_unbridge: "self", client_state, command_id: `bridge-${call._id}` });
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
    await callAction(call.peerLegId!, "bridge", { call_control_id: call.agentLegId, park_after_unbridge: "self", client_state, command_id: `bridge-${call._id}` });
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
    // merged into a conference: this call's browser leg was dropped on purpose, the caller is still talking
    if (call.merge?.role === "dropped") return;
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
  // the agent left a merged conference: the other caller goes too
  if (leg === "agent" && call.merge?.role === "keep") await endMergedPartner(call.merge.partnerCallId, time, cause);
  void tickQueue().catch(() => {}); // an agent may be free now
}

async function endMergedPartner(partnerId: string, time: Date, cause: string) {
  const partner = await calls().findOneAndUpdate({ _id: partnerId, endedAt: null }, [{
    $set: {
      endedAt: time, hangupCause: { $literal: cause || null },
      durationSeconds: { $cond: [isNull("$answeredAt"), 0, seconds(time, "$answeredAt")] },
      status: { $cond: [isNull("$answeredAt"), "missed", "completed"] },
    },
  }], { returnDocument: "after" });
  if (partner?.peerLegId) await hangup(partner.peerLegId);
}

async function onHangup(p: any, at: string) {
  let found = await findCall(p);
  if (!found?.leg) return;
  const t = found.call.transfer;
  if (t) {
    if (found.leg === "transfer") {
      if (t.state === "ringing") return failTransfer(found.call, String(p.hangup_cause ?? "failed"));
      // the transfer worked: the colleague's leg is now simply the agent's leg
      found = { ...found, leg: "agent", agent: String(found.call.agentId) };
    } else if (found.leg === "agent" && t.fromLegs.includes(String(p.call_control_id))) {
      // the first agent's phone ends after a successful transfer. While the colleague is still ringing it means they left: remember it.
      if (t.state === "ringing") await calls().updateOne({ _id: found.call._id }, { $set: { "transfer.fromGone": true } });
      if (t.state !== "failed") return;
    }
  }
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
      // the colleague's leg of a transfer
      if (state.leg === "transfer") {
        const cur = await calls().findOne({ _id: state.callId });
        if (!cur?.transfer || cur.endedAt || cur.transfer.state !== "ringing") return hangup(p.call_control_id);
        if (!cur.transfer.legId) await calls().updateOne({ _id: cur._id, "transfer.legId": null }, { $set: { "transfer.legId": p.call_control_id } });
        return;
      }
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
  // a transferred call that was offered to this agent: refusing it sends the call back to the first agent
  const offered = await calls().find({ ...(callId ? { _id: callId } : {}), "transfer.state": "ringing", "transfer.toAgentId": me, endedAt: null }).toArray();
  for (const c of offered) await failTransfer(c, "declined");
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


// ---------------------------------------------------------------------------------------------
// Call transfer. The first agent stays on the line with the caller while the colleague is rung.
// Telnyx "transfer" is sent on the caller's leg: it dials the colleague's browser, and when they answer the
// caller is connected to them and the first agent's leg ends. If the colleague does not answer, nothing changes.
// ---------------------------------------------------------------------------------------------

/** The colleague answered: they now own the call */
async function completeTransfer(call: CallDoc, p: any) {
  const t = call.transfer;
  if (!t) return;
  if (call.endedAt || t.state !== "ringing") return hangup(p.call_control_id);
  // to an outside number the call stays on the first agent's record (logs, recordings); to a colleague it moves to them
  const toNumber = t.toNumber ?? null;
  const claimed = await calls().findOneAndUpdate(
    { _id: call._id, endedAt: null, "transfer.state": "ringing" },
    { $set: { ...(toNumber ? {} : { agentId: t.toAgentId }), agentLegId: String(p.call_control_id), "transfer.state": "done" }, $push: { transfers: { from: t.fromAgentId, to: toNumber ? null : t.toAgentId, ...(toNumber ? { toNumber, toName: t.toName ?? null } : {}), at: new Date() } } },
    { returnDocument: "after" },
  );
  if (!claimed) return hangup(p.call_control_id);
  // the first agent leaves the call now (Telnyx normally ends their leg itself; hanging up again is harmless)
  await Promise.all((t.fromLegs ?? []).map((id) => hangup(id)));
  const client_state = encodeState({ callId: call._id, leg: "peer" });
  // keep recording the conversation with the new agent (a no-op error if the first recording is still running)
  if (call.peerLegId) await callAction(call.peerLegId, "record_start", { format: "mp3", channels: "dual", client_state, command_id: `record-${call._id}-xfer` }).catch(() => {});
}
async function failTransfer(call: CallDoc, reason: string) {
  const row = await calls().findOneAndUpdate(
    { _id: call._id, "transfer.state": "ringing" },
    { $set: { "transfer.state": "failed", "transfer.reason": reason, "transfer.failedAt": new Date() } },
    { returnDocument: "after" },
  );
  if (!row?.transfer) return;
  await Promise.all([row.transfer.legId, row.transfer.sipLegId].filter((id): id is string => !!id).map(hangup));
  // the first agent already left while we were ringing the colleague: nobody is left, end the caller too
  if (row.transfer.fromGone && row.peerLegId) await hangup(row.peerLegId);
}

/** A transfer whose webhooks never arrived must not block the colleague forever */
async function sweepTransfers() {
  const stale = await calls().find({ "transfer.state": "ringing", endedAt: null, "transfer.startedAt": { $lt: new Date(Date.now() - 50_000) } }).toArray();
  for (const c of stale) await failTransfer(c, "timeout");
}

const activeCallOf = (agentId: string, callId?: string) =>
  calls().findOne({ agentId: new ObjectId(agentId), endedAt: null, status: "answered", $nor: [{ "transfer.state": "done", "transfer.toNumber": { $ne: null } }], ...(callId ? { _id: callId } : {}) }, { sort: { startedAt: -1 } });

/** Colleagues the agent can hand the call to, and how the current transfer (if any) is going */
export async function transferInfo(agentId: string) {
  const [team, call] = await Promise.all([teamStatus(), calls().findOne({ agentId: new ObjectId(agentId), endedAt: null, transfer: { $ne: null } }, { sort: { startedAt: -1 } })]);
  const names = new Map(team.agents.map((a) => [a.id, a.name]));
  const t = call?.transfer;
  const recent = t && (t.state === "ringing" || (t.state === "failed" && t.failedAt && Date.now() - t.failedAt.getTime() < 30_000));
  return {
    onCall: !!(await activeCallOf(agentId)),
    contacts: (await transferContacts().find({ active: true }).sort({ name: 1 }).toArray()).map((c) => ({ id: String(c._id), name: c.name, number: c.number })),
    colleagues: team.agents.filter((a) => a.id !== agentId).map((a) => ({ id: a.id, name: a.name, status: a.status })),
    transfer: recent && t ? { state: t.state, to: t.toName ?? t.toNumber ?? names.get(String(t.toAgentId)) ?? "colleague", reason: t.reason ?? null } : null,
  };
}

export async function transferCall(agentId: string, toAgentId: string, callId?: string) {
  if (!ObjectId.isValid(toAgentId)) throw new UserError("Choose a colleague");
  if (toAgentId === agentId) throw new UserError("You cannot transfer a call to yourself");
  const call = await activeCallOf(agentId, callId);
  if (!call || !call.peerLegId) throw new UserError("You are not on a call");
  if (call.transfer?.state === "ringing") throw new UserError("A transfer is already in progress");
  const target = await users().findOne({ _id: new ObjectId(toAgentId), role: "agent", active: true, sipUsername: { $nin: [null, ""] } });
  if (!target || !isOnline(target)) throw new UserError("That agent is not online");
  const [busy, reserved] = await Promise.all([busyMap(), reservedAgentIds()]);
  if (busy.has(toAgentId)) throw new UserError(`${target.name} is on another call`);
  if (reserved.has(toAgentId)) throw new UserError(`${target.name} is being rung for another call`);
  const me = await users().findOne({ _id: new ObjectId(agentId) });
  const mine = call.ring?.find((e) => String(e.agentId) === agentId);
  const fromLegs = [call.agentLegId, call.sipLegId, mine?.legId, mine?.sipLegId].filter((id): id is string => !!id);
  const marked = await calls().findOneAndUpdate(
    { _id: call._id, agentId: call.agentId, endedAt: null, "transfer.state": { $ne: "ringing" } },
    { $set: { transfer: { fromAgentId: new ObjectId(agentId), toAgentId: target._id, sipUsername: target.sipUsername!, state: "ringing", startedAt: new Date(), legId: null, sipLegId: null, fromLegs } } },
    { returnDocument: "after" },
  );
  if (!marked) throw new UserError("The call has just ended");
  const customer = call.direction === "inbound" ? call.fromNumber : call.toNumber;
  void notifyAgent(target._id, { title: "Transferred call", body: `${me?.name ?? "A colleague"}: ${customer}`, tag: "call", requireInteraction: true, kind: "incoming" }, 30);
  try {
    await callAction(call.peerLegId, "transfer", {
      to: `sip:${target.sipUsername}@sip.telnyx.com`,
      from: call.direction === "inbound" ? call.toNumber : call.fromNumber,
      custom_headers: [
        { name: "X-Caller", value: customer }, { name: "X-Call-Id", value: call._id },
        { name: "X-Agent", value: target.sipUsername! }, { name: "X-Transfer", value: me?.name ?? "a colleague" },
      ],
      timeout_secs: 30,
      client_state: encodeState({ callId: call._id, leg: "peer" }),
      target_leg_client_state: encodeState({ callId: call._id, leg: "transfer", a: String(target._id) }),
      command_id: `xfer-${call._id}-${Date.now()}`,
    });
  } catch (e: any) {
    await failTransfer(marked, "dial_failed");
    throw new UserError("Could not start the transfer. Please try again.");
  }
  return { ok: true, to: target.name };
}

/** The first agent changed their mind while the colleague was still ringing */
/** Blind transfer to a number the admin saved as a transfer contact. The caller stays with the agent until that phone answers, then the agent drops out. */
export async function transferToContact(agentId: string, contactId: string, callId?: string) {
  const contact = ObjectId.isValid(contactId) ? await transferContacts().findOne({ _id: new ObjectId(contactId), active: true }) : null;
  if (!contact) throw new UserError("Choose a contact from the list");
  const toNumber = contact.number;
  const call = await activeCallOf(agentId, callId);
  if (!call || !call.peerLegId) throw new UserError("You are not on a call");
  if (call.transfer?.state === "ringing") throw new UserError("A transfer is already in progress");
  if (call.merge) throw new UserError("A conference call cannot be transferred");
  if (await numbers().findOne({ number: toNumber })) throw new UserError("That is one of your own numbers. Transfer to a colleague instead.");
  const mine = call.ring?.find((e) => String(e.agentId) === agentId);
  const fromLegs = [call.agentLegId, call.sipLegId, mine?.legId, mine?.sipLegId].filter((id): id is string => !!id);
  const marked = await calls().findOneAndUpdate(
    { _id: call._id, agentId: call.agentId, endedAt: null, "transfer.state": { $ne: "ringing" } },
    { $set: { transfer: { fromAgentId: new ObjectId(agentId), toAgentId: null, toNumber, toName: contact.name, sipUsername: "", state: "ringing", startedAt: new Date(), legId: null, sipLegId: null, fromLegs } } },
    { returnDocument: "after" },
  );
  if (!marked) throw new UserError("The call has just ended");
  try {
    await callAction(call.peerLegId, "transfer", {
      to: toNumber,
      from: call.direction === "inbound" ? call.toNumber : call.fromNumber,
      timeout_secs: 30,
      client_state: encodeState({ callId: call._id, leg: "peer" }),
      target_leg_client_state: encodeState({ callId: call._id, leg: "transfer", a: "" }),
      command_id: `xfer-${call._id}-${Date.now()}`,
    });
  } catch (e: any) {
    await failTransfer(marked, "dial_failed");
    throw new UserError("Could not start the transfer. Please try again.");
  }
  return { ok: true, to: contact.name };
}

export async function cancelTransfer(agentId: string) {
  const call = await calls().findOne({ agentId: new ObjectId(agentId), endedAt: null, "transfer.state": "ringing" });
  if (call) await failTransfer(call, "cancelled");
}


// ---------------------------------------------------------------------------------------------
// Merge (conference). The agent is on two incoming calls (call waiting): put both callers and the agent in one conference.
// The call the agent is talking on (or the older one) keeps the agent's browser leg. The other browser leg is dropped
// and its caller is moved into the conference. Only incoming calls: they are bridged with park_after_unbridge, so a caller
// is parked, not hung up, when it leaves the bridge.
// ---------------------------------------------------------------------------------------------

const agentLegsOf = (c: CallDoc) => {
  const mine = c.ring?.find((e) => String(e.agentId) === String(c.agentId));
  return [...new Set([c.agentLegId, c.sipLegId, mine?.legId, mine?.sipLegId].filter((id): id is string => !!id))];
};

async function joinConference(conferenceId: string, legId: string) {
  let last: unknown;
  for (let i = 0; i < 4; i++) { // the leg may need a moment to be parked after it left the bridge
    try { await telnyx(`/conferences/${conferenceId}/actions/join`, "POST", { call_control_id: legId, command_id: `join-${legId}-${i}` }); return; }
    catch (e) { last = e; await new Promise((r) => setTimeout(r, 500)); }
  }
  throw last;
}

export async function mergeCalls(agentId: string, callId?: string) {
  const me = new ObjectId(agentId);
  const active = await calls().find({ agentId: me, endedAt: null, status: "answered", $nor: [{ "transfer.state": "done", "transfer.toNumber": { $ne: null } }] }).sort({ answeredAt: 1 }).toArray();
  if (active.length !== 2) throw new UserError("Merge needs two calls at the same time");
  if (active.some((c) => c.direction !== "inbound" || !c.agentLegId || !c.peerLegId)) throw new UserError("Only two incoming calls can be merged");
  if (active.some((c) => c.merge || c.transfer?.state === "ringing")) throw new UserError("These calls cannot be merged right now");
  const keep = active.find((c) => c._id === callId) ?? active[0];
  const drop = active.find((c) => c._id !== keep._id)!;
  const now = new Date();
  const marked = await calls().updateOne({ _id: keep._id, merge: null, endedAt: null }, { $set: { merge: { partnerCallId: drop._id, role: "keep", state: "merging", at: now } } });
  if (!marked.modifiedCount) throw new UserError("These calls cannot be merged right now");
  await calls().updateOne({ _id: drop._id }, { $set: { merge: { partnerCallId: keep._id, role: "dropped", state: "merging", at: now } } });
  const fail = async (msg: string, hangUp: (string | null)[] = []) => {
    await calls().updateMany({ _id: { $in: [keep._id, drop._id] } }, { $set: { "merge.state": "failed" } });
    await Promise.all(hangUp.filter((x): x is string => !!x).map(hangup));
    throw new UserError(msg);
  };
  let conferenceId: string | undefined;
  try {
    const conf = await telnyx("/conferences", "POST", { call_control_id: keep.agentLegId, name: `conf-${keep._id}`, beep_enabled: "never", command_id: `conf-${keep._id}` });
    conferenceId = conf?.data?.id;
  } catch (e: any) { console.warn("merge: create conference failed:", e.message); }
  if (!conferenceId) {
    // nothing changed for the callers yet
    await calls().updateMany({ _id: { $in: [keep._id, drop._id] } }, { $set: { merge: null } });
    throw new UserError("Could not merge the calls. Both calls are still connected.");
  }
  await calls().updateMany({ _id: { $in: [keep._id, drop._id] } }, { $set: { "merge.conferenceId": conferenceId } });
  try { await joinConference(conferenceId, keep.peerLegId!); }
  catch (e: any) { console.warn("merge: join failed:", e.message); return fail("The merge failed and the calls were ended.", [...agentLegsOf(keep), ...agentLegsOf(drop), keep.peerLegId, drop.peerLegId]); }
  // the second agent leg is not needed any more: its caller is parked, then moved into the conference
  await Promise.all(agentLegsOf(drop).map(hangup));
  try { await joinConference(conferenceId, drop.peerLegId!); }
  catch (e: any) { console.warn("merge: join (2nd caller) failed:", e.message); await fail("The second caller could not be added and was disconnected.", [drop.peerLegId]); }
  await calls().updateMany({ _id: { $in: [keep._id, drop._id] } }, { $set: { "merge.state": "done" } });
  return { ok: true, keptCallId: keep._id, droppedCallId: drop._id };
}
