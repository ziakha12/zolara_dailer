import Flash from "@/components/Flash";
import { Title, button, card, ghost, input } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { transferContacts } from "@/lib/db";
import type { SP } from "@/lib/filters";
import { addContact, deleteContact, toggleContact, updateContact } from "../actions";

export default async function Contacts({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const list = await transferContacts().find({}).sort({ name: 1 }).toArray();
  return (
    <>
      <Title note="Outside phone numbers (a manager, another office, a partner). Agents see these names in the Transfer list and can send a call to any of them. Agents cannot type other numbers.">Transfer contacts</Title>
      <Flash sp={await searchParams} />
      <form action={addContact} className={`${card} mb-4 flex flex-wrap items-end gap-3`}>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">Name
          <input name="name" required minLength={2} maxLength={40} placeholder="e.g. Sales manager" className={`${input} w-56`} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">Phone number
          <input name="number" type="tel" required placeholder="+923001234567" className={`${input} w-56`} />
        </label>
        <button className={button}>Save contact</button>
      </form>
      <ul className="flex flex-col gap-2">
        {list.map((c) => (
          <li key={String(c._id)} className={`${card} flex flex-wrap items-center gap-3 py-3 ${c.active ? "" : "opacity-60"}`}>
            <form action={updateContact} className="flex flex-1 flex-wrap items-center gap-2">
              <input type="hidden" name="id" value={String(c._id)} />
              <input name="name" defaultValue={c.name} required minLength={2} maxLength={40} aria-label="Name" className={`${input} w-52`} />
              <input name="number" type="tel" defaultValue={c.number} required aria-label="Phone number" className={`${input} w-52`} />
              <button className={ghost}>Save</button>
              <span className="text-xs text-muted">{c.active ? "Shown to agents" : "Hidden"}</span>
            </form>
            <form action={toggleContact}><input type="hidden" name="id" value={String(c._id)} /><button className={ghost}>{c.active ? "Hide" : "Show"}</button></form>
            <form action={deleteContact}><input type="hidden" name="id" value={String(c._id)} /><button className={ghost}>Delete</button></form>
          </li>
        ))}
        {!list.length && <li className="py-8 text-center text-sm text-faint">No contacts yet. Add one above.</li>}
      </ul>
    </>
  );
}
