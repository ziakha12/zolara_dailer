import { GridFSBucket, MongoClient, ObjectId } from "mongodb";

export type UserDoc = {
  _id: ObjectId; name: string; email: string; passwordHash: string; role: "admin" | "agent";
  active: boolean; sessionVersion: number; presence: string; lastSeenAt?: Date;
  telnyxCredentialId?: string | null; sipUsername?: string | null; createdAt: Date;
};
export type NumberDoc = { _id: ObjectId; telnyxId: string; number: string; status: string; agentId: ObjectId | null };
/** One agent who is being rung for an inbound call */
export type RingEntry = {
  agentId: ObjectId; sipUsername: string; legId: string | null; sipLegId: string | null;
  state: "ringing" | "declined" | "timeout" | "won" | "cancelled";
};
export type CallDoc = {
  _id: string; agentId: ObjectId | null; direction: "inbound" | "outbound"; fromNumber: string; toNumber: string;
  agentLegId: string | null; peerLegId: string | null; inboundLegId?: string; sipLegId?: string;
  /** inbound ring-all: everyone who was rung, and who picked up first */
  ring?: RingEntry[]; ringedAgentIds?: ObjectId[];
  /** queue: set while every agent was busy and the caller is waiting on hold */
  declinedBy?: ObjectId[]; queuedAt?: Date | null; callerAnswered?: boolean; retryAt?: Date | null; callSessionId: string | null;
  status: string; hangupCause: string | null; startedAt: Date; answeredAt: Date | null; endedAt: Date | null; durationSeconds: number;
  /** call transfer: the agent on the call hands it to a colleague. The caller stays connected to the first agent until the colleague answers. */
  transfer?: TransferDoc | null;
  transfers?: { from: ObjectId; to: ObjectId | null; toNumber?: string | null; toName?: string | null; at: Date }[];
  /** call waiting + merge: two incoming calls of one agent were put into one conference. "keep" owns the agent's browser leg. */
  merge?: { partnerCallId: string; role: "keep" | "dropped"; state: "merging" | "done" | "failed"; conferenceId?: string | null; at: Date } | null;
  /** how the call ended, chosen by the agent after the call (name and kind are copied so old calls keep their label when the list changes) */
  disposition?: CallDisposition | null;
  dispositionSkipped?: boolean;
};
export type TransferContactDoc = { _id: ObjectId; name: string; number: string; active: boolean; createdAt: Date };
export type DispositionKind = "positive" | "neutral" | "negative";
export type CallDisposition = { id: ObjectId | null; name: string; kind: DispositionKind | "custom"; note: string; custom: boolean; by: ObjectId; at: Date };
export type DispositionDoc = { _id: ObjectId; name: string; kind: DispositionKind; active: boolean; system: boolean; order: number; createdAt: Date };
export type TransferDoc = {
  fromAgentId: ObjectId; toAgentId: ObjectId | null; toNumber?: string | null; toName?: string | null; sipUsername: string; state: "ringing" | "done" | "failed";
  startedAt: Date; legId: string | null; sipLegId: string | null;
  fromLegs: string[];            // the first agent's legs: when they end after a successful transfer, that is not the end of the call
  fromGone?: boolean;            // the first agent hung up while the colleague was still ringing
  reason?: string | null; failedAt?: Date | null;
};
export type RecordingDoc = {
  _id: ObjectId; callId: string; telnyxRecordingId: string; sourceUrl: string | null; durationSeconds: number;
  status: "pending" | "saved" | "failed"; error: string | null; sizeBytes: number | null; fileId: ObjectId | null;
  // copied from the call so filters can run directly on this collection
  agentId: ObjectId | null; direction: string; fromNumber: string; toNumber: string; startedAt: Date;
};
export type MessageDoc = {
  _id: ObjectId; telnyxId?: string; agentId: ObjectId | null; direction: "inbound" | "outbound"; fromNumber: string;
  toNumber: string; body: string; media: unknown[]; status: string; error: string | null; createdAt: Date;
};
/** One login (one browser). The cookie holds the id; deleting the document logs that browser out. */
export type SessionDoc = { _id: string; userId: ObjectId; ip: string; userAgent: string; device: string; createdAt: Date; lastSeenAt: Date; expiresAt: Date };
export type ActivityDoc = { _id: ObjectId; userId: ObjectId | null; action: string; detail: string; createdAt: Date };
export type PushSubDoc = { _id: ObjectId; userId: ObjectId; endpoint: string; keys: { p256dh: string; auth: string }; createdAt: Date; updatedAt: Date };
export type EventDoc = { _id: string; eventType: string; payload: unknown; processed: boolean; error: string | null; receivedAt: Date };

const g = globalThis as unknown as { mongo?: MongoClient };

function database() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set in .env");
  g.mongo ??= new MongoClient(uri); // connects automatically on the first query
  return g.mongo.db(process.env.MONGODB_DB || "dialer");
}

export const users = () => database().collection<UserDoc>("users");
export const numbers = () => database().collection<NumberDoc>("numbers");
export const calls = () => database().collection<CallDoc>("calls");
export const transferContacts = () => database().collection<TransferContactDoc>("transferContacts");
export const dispositions = () => database().collection<DispositionDoc>("dispositions");
export const recordings = () => database().collection<RecordingDoc>("recordings");
export const messages = () => database().collection<MessageDoc>("messages");
export const sessions = () => database().collection<SessionDoc>("sessions");
export const activity = () => database().collection<ActivityDoc>("activity");
export const pushSubscriptions = () => database().collection<PushSubDoc>("pushSubscriptions");
export const webhookEvents = () => database().collection<EventDoc>("webhookEvents");
/** MP3 files (GridFS: audio.files + audio.chunks) */
export const audioBucket = () => new GridFSBucket(database(), { bucketName: "audio" });

/** id from a form or URL; null if invalid */
export const oid = (v: unknown) => (typeof v === "string" && /^[0-9a-f]{24}$/i.test(v) ? new ObjectId(v) : null);

export async function logActivity(userId: ObjectId | string | null, action: string, detail = "") {
  await activity().insertOne({ _id: new ObjectId(), userId: userId ? new ObjectId(userId) : null, action, detail, createdAt: new Date() });
}

export async function agentList() {
  const list = await users().find({ role: "agent" }, { projection: { name: 1 } }).sort({ name: 1 }).toArray();
  return list.map((a) => ({ id: String(a._id), name: a.name }));
}

/** userId -> name */
export async function userNames() {
  const list = await users().find({}, { projection: { name: 1 } }).toArray();
  return new Map(list.map((u) => [String(u._id), u.name]));
}

export async function numbersOf(agentId: string) {
  const list = await numbers().find({ agentId: new ObjectId(agentId) }).sort({ number: 1 }).toArray();
  return list.map((n) => n.number);
}
