import { randomBytes, scryptSync } from "node:crypto";
import { MongoClient } from "mongodb";

const { MONGODB_URI, MONGODB_DB = "dialer", ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!MONGODB_URI) throw new Error("Set MONGODB_URI");
const client = new MongoClient(MONGODB_URI);
await client.connect();
const db = client.db(MONGODB_DB);

/** create an index; if an older version made the same index with different options, drop it and recreate (no data is lost) */
async function ensureIndex(coll, keys, options = {}) {
  const c = db.collection(coll);
  try {
    await c.createIndex(keys, options);
  } catch (e) {
    if (e?.code !== 85 && e?.code !== 86) throw e;
    const name = Object.entries(keys).map(([k, v]) => `${k}_${v}`).join("_");
    console.log(`Index ${coll}.${name} differs from the old one - recreating`);
    await c.dropIndex(name);
    await c.createIndex(keys, options);
  }
}

/** unique only among documents where the field is a string */
const uniqueString = (field) => ({ unique: true, partialFilterExpression: { [field]: { $type: "string" } } });

await ensureIndex("users", { email: 1 }, { unique: true });
await ensureIndex("numbers", { number: 1 }, { unique: true });
await ensureIndex("numbers", { agentId: 1 });
await ensureIndex("calls", { startedAt: -1 });
await ensureIndex("calls", { agentId: 1, startedAt: -1 });
await ensureIndex("calls", { agentLegId: 1 });
await ensureIndex("calls", { peerLegId: 1 });
await ensureIndex("calls", { callSessionId: 1 });
await ensureIndex("calls", { inboundLegId: 1 }, uniqueString("inboundLegId"));
await ensureIndex("sessions", { userId: 1 });
await ensureIndex("sessions", { expiresAt: 1 }, { expireAfterSeconds: 0 }); // expired logins clean themselves up
await ensureIndex("recordings", { telnyxRecordingId: 1 }, { unique: true });
await ensureIndex("recordings", { startedAt: -1 });
await ensureIndex("recordings", { callId: 1 });
await ensureIndex("messages", { telnyxId: 1 }, uniqueString("telnyxId"));
await ensureIndex("messages", { agentId: 1, createdAt: -1 });
await ensureIndex("messages", { createdAt: -1 });
await ensureIndex("activity", { createdAt: -1 });
await ensureIndex("pushSubscriptions", { endpoint: 1 }, { unique: true });
await ensureIndex("pushSubscriptions", { userId: 1 });
await ensureIndex("webhookEvents", { processed: 1, receivedAt: -1 });

if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  if (ADMIN_PASSWORD.length < 8) throw new Error("ADMIN_PASSWORD must be at least 8 characters");
  const salt = randomBytes(16).toString("hex");
  const passwordHash = `${salt}:${scryptSync(ADMIN_PASSWORD, salt, 64).toString("hex")}`;
  const r = await db.collection("users").updateOne(
    { email: ADMIN_EMAIL.toLowerCase() },
    { $setOnInsert: { name: "Admin", passwordHash, role: "admin", active: true, sessionVersion: 1, presence: "offline", createdAt: new Date() } },
    { upsert: true },
  );
  console.log(r.upsertedCount ? "Admin created" : "Admin already exists");
}
console.log("MongoDB is ready");
await client.close();
