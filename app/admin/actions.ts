"use server";
import { ObjectId } from "mongodb";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hashPassword, offlineIfNoSessions, requireRole, revokeSessions } from "@/lib/auth";
import { dispositions, logActivity, numbers, oid, recordings, sessions, transferContacts, users, type DispositionKind } from "@/lib/db";
import { normalizeNumber } from "@/lib/phone";
import { allDispositions } from "@/lib/dispositions";
import { env, telnyx } from "@/lib/telnyx";
import { saveRecordingAudio } from "@/lib/recordings";

function done(path: string, ok: string): never {
  revalidatePath(path);
  redirect(`${path}?ok=${encodeURIComponent(ok)}`);
}
const fail = (path: string, msg: string): never => redirect(`${path}?error=${encodeURIComponent(msg)}`);
/** forms on an agent's own page send back=/admin/agents/<id> so the admin returns there */
const backTo = (form: FormData) => {
  const b = String(form.get("back") ?? "");
  return /^\/admin\/agents(\/[0-9a-f]{24})?$/.test(b) ? b : "/admin/agents";
};

export async function createAgent(form: FormData) {
  const admin = await requireRole("admin");
  const name = String(form.get("name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const path = "/admin/agents";
  if (!name || !email.includes("@") || password.length < 8) fail(path, "Enter a name, a valid email and a password of 8+ characters");
  if (await users().findOne({ email })) fail(path, "This email is already in use");

  let cred: any;
  try {
    cred = (await telnyx("/telephony_credentials", "POST", {
      connection_id: env("TELNYX_CREDENTIAL_CONNECTION_ID"), name: `agent-${email}`,
    })).data;
  } catch (e: any) { fail(path, e.message); }

  await users().insertOne({
    _id: new ObjectId(), name, email, passwordHash: hashPassword(password), role: "agent", active: true,
    sessionVersion: 1, presence: "offline", telnyxCredentialId: cred.id, sipUsername: cred.sip_username, createdAt: new Date(),
  });
  await logActivity(admin.id, "agent_created", email);
  done(path, "Agent created. Now assign a number on the Numbers page.");
}

export async function toggleAgent(form: FormData) {
  const admin = await requireRole("admin");
  const path = backTo(form);
  const _id = oid(form.get("id"));
  const agent = (_id && (await users().findOne({ _id, role: "agent" }))) || fail(path, "Agent not found");
  try {
    if (agent.active) {
      // deleting the credential stops the browser from registering with Telnyx again
      if (agent.telnyxCredentialId) {
        await telnyx(`/telephony_credentials/${agent.telnyxCredentialId}`, "DELETE").catch((e) => {
          if (!String(e.message).startsWith("Telnyx 404")) throw e;
        });
      }
      await users().updateOne({ _id: agent._id }, {
        $set: { active: false, presence: "offline", telnyxCredentialId: null, sipUsername: null }, $inc: { sessionVersion: 1 },
      });
      await numbers().updateMany({ agentId: agent._id }, { $set: { agentId: null } });
      await revokeSessions(String(agent._id)); // logged out everywhere
    } else {
      const cred = (await telnyx("/telephony_credentials", "POST", {
        connection_id: env("TELNYX_CREDENTIAL_CONNECTION_ID"), name: `agent-${agent.email}`,
      })).data;
      await users().updateOne({ _id: agent._id }, { $set: { active: true, telnyxCredentialId: cred.id, sipUsername: cred.sip_username } });
    }
  } catch (e: any) { fail(path, e.message); }
  await logActivity(admin.id, agent.active ? "agent_disabled" : "agent_enabled", agent.email);
  done(path, "Updated");
}

export async function resetPassword(form: FormData) {
  const admin = await requireRole("admin");
  const password = String(form.get("password") ?? "");
  const path = backTo(form);
  if (password.length < 8) fail(path, "Password must be at least 8 characters");
  const _id = oid(form.get("id"));
  const a = _id && (await users().findOneAndUpdate(
    { _id, role: "agent" }, { $set: { passwordHash: hashPassword(password) }, $inc: { sessionVersion: 1 } },
  ));
  if (a) { await revokeSessions(String(a._id)); await offlineIfNoSessions(String(a._id)); await logActivity(admin.id, "password_reset", a.email); }
  done(path, "Password changed. The agent was logged out of every device.");
}

/** Edit an agent's name and email */
export async function updateAgent(form: FormData) {
  const admin = await requireRole("admin");
  const _id = oid(form.get("id"));
  const path = _id ? `/admin/agents/${_id}` : "/admin/agents";
  const name = String(form.get("name") ?? "").trim().replace(/\s+/g, " ");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (name.length < 2 || name.length > 60) fail(path, "Enter a name between 2 and 60 characters");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(path, "Enter a valid email address");
  const agent = (_id && (await users().findOne({ _id, role: "agent" }))) || fail("/admin/agents", "Agent not found");
  if (email !== agent.email && (await users().findOne({ email }))) fail(path, "This email is already in use by someone else");
  await users().updateOne({ _id: agent._id }, { $set: { name, email } });
  await logActivity(admin.id, "agent_edited", `${agent.email}${email !== agent.email ? ` → ${email}` : ""}${name !== agent.name ? ` (name: ${agent.name} → ${name})` : ""}`);
  done(path, "Details saved");
}

/** Log an agent out of one browser */
export async function logOutAgentDevice(form: FormData) {
  const admin = await requireRole("admin");
  const _id = oid(form.get("id"));
  const path = _id ? `/admin/agents/${_id}` : "/admin/agents";
  if (_id) {
    await sessions().deleteOne({ _id: String(form.get("sid") ?? ""), userId: _id });
    await offlineIfNoSessions(String(_id));
    await logActivity(admin.id, "agent_device_logged_out", String(_id));
  }
  done(path, "Logged out of that device");
}

/** Log an agent out of every browser */
export async function logOutAgentEverywhere(form: FormData) {
  const admin = await requireRole("admin");
  const _id = oid(form.get("id"));
  const path = _id ? `/admin/agents/${_id}` : "/admin/agents";
  if (_id) {
    await revokeSessions(String(_id));
    await offlineIfNoSessions(String(_id));
    await logActivity(admin.id, "agent_logged_out_everywhere", String(_id));
  }
  done(path, "Logged out of all devices");
}

/** Copy every purchased number in the Telnyx account into the database */
export async function syncNumbers() {
  const admin = await requireRole("admin");
  const path = "/admin/numbers";
  const all: any[] = [];
  try {
    for (let page = 1, pages = 1; page <= pages; page++) {
      const r = await telnyx(`/phone_numbers?page[number]=${page}&page[size]=250`);
      all.push(...r.data);
      pages = r.meta?.total_pages ?? 1;
    }
  } catch (e: any) { fail(path, e.message); }
  for (const n of all) {
    await numbers().updateOne(
      { number: n.phone_number },
      { $set: { telnyxId: String(n.id), status: n.status }, $setOnInsert: { agentId: null } },
      { upsert: true },
    );
  }
  // numbers that were removed from Telnyx
  await numbers().deleteMany({ number: { $nin: all.map((n) => n.phone_number) } });
  await logActivity(admin.id, "numbers_synced", `${all.length} numbers`);
  done(path, `${all.length} numbers synced`);
}

export async function assignNumber(form: FormData) {
  const admin = await requireRole("admin");
  const path = "/admin/numbers";
  const numberId = oid(form.get("id"));
  const num = (numberId && (await numbers().findOne({ _id: numberId }))) || fail(path, "Number not found");
  const chosen = String(form.get("agent") ?? "");
  const agentId = oid(chosen);
  const agent = agentId ? await users().findOne({ _id: agentId, role: "agent", active: true }) : null;
  if (chosen && !agent) fail(path, "Agent not found");

  let warning = "";
  if (agent) {
    try {
      // route incoming calls to our webhook
      await telnyx(`/phone_numbers/${num.telnyxId}`, "PATCH", { connection_id: env("TELNYX_VOICE_APP_ID") });
    } catch (e: any) { fail(path, e.message); }
    try {
      await telnyx(`/messaging_phone_numbers/${encodeURIComponent(num.number)}`, "PATCH", { messaging_profile_id: env("TELNYX_MESSAGING_PROFILE_ID") });
    } catch (e: any) { warning = ` But messaging setup failed: ${e.message}`; }
  }
  await numbers().updateOne({ _id: num._id }, { $set: { agentId: agent?._id ?? null } });
  await logActivity(admin.id, agent ? "number_assigned" : "number_unassigned", `${num.number}${agent ? ` → ${agent.email}` : ""}`);
  done(path, (agent ? "Number assigned." : "Number unassigned.") + warning);
}

export async function retryRecording(form: FormData) {
  await requireRole("admin");
  const _id = oid(form.get("id"));
  if (_id && (await recordings().findOne({ _id }))) await saveRecordingAudio(_id, true);
  revalidatePath("/admin/recordings");
}

/** Ring-all: send every number's calls and messages to this dialer, whether or not an agent is assigned to it */
export async function connectAllNumbers() {
  const admin = await requireRole("admin");
  const path = "/admin/numbers";
  const list = await numbers().find().toArray();
  let ok = 0;
  const problems: string[] = [];
  for (const n of list) {
    try {
      await telnyx(`/phone_numbers/${n.telnyxId}`, "PATCH", { connection_id: env("TELNYX_VOICE_APP_ID") });
      ok++;
    } catch (e: any) { problems.push(`${n.number}: ${e.message}`); continue; }
    try {
      await telnyx(`/messaging_phone_numbers/${encodeURIComponent(n.number)}`, "PATCH", { messaging_profile_id: env("TELNYX_MESSAGING_PROFILE_ID") });
    } catch (e: any) { problems.push(`${n.number} (messaging): ${e.message}`); }
  }
  await logActivity(admin.id, "numbers_connected", `${ok}/${list.length}`);
  if (problems.length) fail(path, `${ok} of ${list.length} numbers connected. Problems: ${problems.slice(0, 3).join(" | ")}`);
  done(path, `All ${ok} numbers now ring the dialer`);
}


// ---- call dispositions (outcomes the agents choose after a call) ----
const DISP = "/admin/dispositions";
const kindOf = (v: unknown): DispositionKind => (v === "positive" || v === "negative" ? v : "neutral");
const cleanName = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");

export async function addDisposition(form: FormData) {
  const admin = await requireRole("admin");
  const name = cleanName(form.get("name"));
  if (name.length < 2 || name.length > 40) fail(DISP, "The name must be 2 to 40 characters");
  const all = await allDispositions();
  if (all.some((d) => d.name.toLowerCase() === name.toLowerCase())) fail(DISP, "There is already an outcome with this name");
  await dispositions().insertOne({ _id: new ObjectId(), name, kind: kindOf(form.get("kind")), active: true, system: false, order: Math.max(-1, ...all.map((d) => d.order)) + 1, createdAt: new Date() });
  await logActivity(admin.id, "disposition.add", name);
  done(DISP, `Added "${name}"`);
}

export async function updateDisposition(form: FormData) {
  const admin = await requireRole("admin");
  const id = oid(form.get("id"));
  const name = cleanName(form.get("name"));
  if (!id) return fail(DISP, "Outcome not found");
  if (name.length < 2 || name.length > 40) fail(DISP, "The name must be 2 to 40 characters");
  const clash = await dispositions().findOne({ _id: { $ne: id }, name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } });
  if (clash) fail(DISP, "There is already an outcome with this name");
  await dispositions().updateOne({ _id: id }, { $set: { name, kind: kindOf(form.get("kind")) } });
  await logActivity(admin.id, "disposition.update", name);
  done(DISP, "Saved");
}

export async function toggleDisposition(form: FormData) {
  const admin = await requireRole("admin");
  const id = oid(form.get("id"));
  if (!id) return fail(DISP, "Outcome not found");
  const d = await dispositions().findOne({ _id: id });
  if (!d) return fail(DISP, "Outcome not found");
  await dispositions().updateOne({ _id: id }, { $set: { active: !d.active } });
  await logActivity(admin.id, d.active ? "disposition.hide" : "disposition.show", d.name);
  done(DISP, d.active ? `"${d.name}" is hidden from agents` : `"${d.name}" is available again`);
}

/** Only outcomes the admin added can be deleted; the built-in ones can be hidden. Old calls keep their label either way. */
export async function deleteDisposition(form: FormData) {
  const admin = await requireRole("admin");
  const id = oid(form.get("id"));
  const d = id ? await dispositions().findOne({ _id: id }) : null;
  if (!d) return fail(DISP, "Outcome not found");
  if (d.system) fail(DISP, "Built-in outcomes cannot be deleted. Hide it instead.");
  await dispositions().deleteOne({ _id: d._id });
  await logActivity(admin.id, "disposition.delete", d.name);
  done(DISP, `Deleted "${d.name}"`);
}


// ---- transfer contacts (outside numbers agents may transfer calls to) ----
const CONTACTS = "/admin/contacts";

async function readContact(form: FormData, ignore?: ObjectId) {
  const name = cleanName(form.get("name"));
  const number = normalizeNumber(form.get("number"));
  if (name.length < 2 || name.length > 40) fail(CONTACTS, "The name must be 2 to 40 characters");
  if (!number) fail(CONTACTS, "Enter the number with country code, like +923001234567");
  if (await numbers().findOne({ number: number! })) fail(CONTACTS, "That is one of your own numbers");
  const clash = await transferContacts().findOne({ ...(ignore ? { _id: { $ne: ignore } } : {}), number: number! });
  if (clash) fail(CONTACTS, `This number is already saved as "${clash.name}"`);
  return { name, number: number! };
}

export async function addContact(form: FormData) {
  const admin = await requireRole("admin");
  const c = await readContact(form);
  await transferContacts().insertOne({ _id: new ObjectId(), ...c, active: true, createdAt: new Date() });
  await logActivity(admin.id, "contact.add", `${c.name} ${c.number}`);
  done(CONTACTS, `Saved ${c.name}`);
}

export async function updateContact(form: FormData) {
  const admin = await requireRole("admin");
  const id = oid(form.get("id"));
  if (!id) return fail(CONTACTS, "Contact not found");
  const c = await readContact(form, id);
  await transferContacts().updateOne({ _id: id }, { $set: c });
  await logActivity(admin.id, "contact.update", `${c.name} ${c.number}`);
  done(CONTACTS, "Saved");
}

export async function toggleContact(form: FormData) {
  const admin = await requireRole("admin");
  const id = oid(form.get("id"));
  const c = id ? await transferContacts().findOne({ _id: id }) : null;
  if (!c) return fail(CONTACTS, "Contact not found");
  await transferContacts().updateOne({ _id: c._id }, { $set: { active: !c.active } });
  await logActivity(admin.id, c.active ? "contact.hide" : "contact.show", c.name);
  done(CONTACTS, c.active ? `${c.name} is hidden from agents` : `${c.name} is available again`);
}

export async function deleteContact(form: FormData) {
  const admin = await requireRole("admin");
  const id = oid(form.get("id"));
  const c = id ? await transferContacts().findOne({ _id: id }) : null;
  if (!c) return fail(CONTACTS, "Contact not found");
  await transferContacts().deleteOne({ _id: c._id });
  await logActivity(admin.id, "contact.delete", c.name);
  done(CONTACTS, `Deleted ${c.name}`);
}
