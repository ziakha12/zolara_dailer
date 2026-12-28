import Flash from "@/components/Flash";
import DispositionBadge from "@/components/DispositionBadge";
import { Title, button, card, ghost, input } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { calls } from "@/lib/db";
import { allDispositions } from "@/lib/dispositions";
import type { SP } from "@/lib/filters";
import { addDisposition, deleteDisposition, toggleDisposition, updateDisposition } from "../actions";

const KINDS = [["positive", "Good outcome"], ["neutral", "Neutral"], ["negative", "Bad outcome"]];

export default async function Dispositions({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const list = await allDispositions();
  const typed = await calls().aggregate<{ _id: string; n: number }>([
    { $match: { "disposition.custom": true } }, { $group: { _id: "$disposition.name", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 12 },
  ]).toArray();
  return (
    <>
      <Title note="After a call, agents choose one of these outcomes (or type their own) and can add a note. They appear in call logs and stats.">Call outcomes</Title>
      <Flash sp={await searchParams} />
      <form action={addDisposition} className={`${card} mb-4 flex flex-wrap items-end gap-3`}>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">New outcome
          <input name="name" required minLength={2} maxLength={40} placeholder="e.g. Quote sent" className={`${input} w-64`} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">Type
          <select name="kind" defaultValue="neutral" className={input}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <button className={button}>Add outcome</button>
      </form>

      <ul className="flex flex-col gap-2">
        {list.map((d) => (
          <li key={String(d._id)} className={`${card} flex flex-wrap items-center gap-3 py-3 ${d.active ? "" : "opacity-60"}`}>
            <form action={updateDisposition} className="flex flex-1 flex-wrap items-center gap-2">
              <input type="hidden" name="id" value={String(d._id)} />
              <input name="name" defaultValue={d.name} required minLength={2} maxLength={40} aria-label="Name" className={`${input} w-56`} />
              <select name="kind" defaultValue={d.kind} aria-label="Type" className={input}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              <button className={ghost}>Save</button>
              <DispositionBadge d={{ name: d.active ? "Shown to agents" : "Hidden", kind: d.active ? d.kind : "neutral" }} />
            </form>
            <form action={toggleDisposition}><input type="hidden" name="id" value={String(d._id)} /><button className={ghost}>{d.active ? "Hide" : "Show"}</button></form>
            {!d.system && <form action={deleteDisposition}><input type="hidden" name="id" value={String(d._id)} /><button className={ghost}>Delete</button></form>}
          </li>
        ))}
      </ul>

      {typed.length > 0 && (
        <section className={`${card} mt-6`}>
          <h2 className="mb-1 text-sm font-semibold">Typed by agents</h2>
          <p className="mb-3 text-xs text-muted">Outcomes agents wrote themselves. Add the common ones to the list above.</p>
          <ul className="flex flex-col gap-2">
            {typed.map((t) => (
              <li key={t._id} className="flex flex-wrap items-center gap-3 text-sm">
                <DispositionBadge d={{ name: t._id, kind: "custom" }} /><span className="text-xs text-muted">{t.n} {t.n === 1 ? "call" : "calls"}</span>
                <form action={addDisposition} className="ml-auto"><input type="hidden" name="name" value={t._id} /><input type="hidden" name="kind" value="neutral" /><button className={ghost}>Add to list</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
