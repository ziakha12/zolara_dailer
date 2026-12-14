import type { SP } from "@/lib/filters";

export default function Flash({ sp }: { sp: SP }) {
  return (
    <>
      {typeof sp.ok === "string" && <p className="mb-3 rounded-lg bg-ok p-3 text-sm text-ok-fg">{sp.ok}</p>}
      {typeof sp.error === "string" && <p className="mb-3 rounded-lg bg-bad p-3 text-sm text-bad-fg">{sp.error}</p>}
    </>
  );
}
