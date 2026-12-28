export const kindStyle: Record<string, string> = {
    positive: "bg-ok/15 text-fg ring-ok/40",
    neutral: "bg-surface-2 text-fg ring-line",
    negative: "bg-bad/15 text-fg ring-bad/40",
    custom: "bg-warn/25 text-fg ring-warn/50",
  };
  export const kindDot: Record<string, string> = { positive: "bg-ok", neutral: "bg-faint", negative: "bg-bad", custom: "bg-warn" };
  
  export default function DispositionBadge({ d }: { d?: { name: string; kind: string; note?: string } | null }) {
    if (!d) return <span className="text-faint">—</span>;
    return (
      <span title={d.note || undefined} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${kindStyle[d.kind] ?? kindStyle.neutral}`}>
        <i className={`h-1.5 w-1.5 rounded-full ${kindDot[d.kind] ?? kindDot.neutral}`} />{d.name}
      </span>
    );
  }
  