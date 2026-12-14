import { currentUser } from "@/lib/auth";
import { audioBucket, logActivity, oid, recordings } from "@/lib/db";

/** Admin only. Range support lets the player seek. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (user?.role !== "admin") return new Response("Forbidden", { status: 403 });
  const _id = oid((await params).id);
  const rec = _id && (await recordings().findOne({ _id }));
  if (!rec?.fileId || !rec.sizeBytes) return new Response("Not found", { status: 404 });
  const size = rec.sizeBytes;
  const download = new URL(req.url).searchParams.has("download");
  const headers: Record<string, string> = {
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="call-${rec.callId}.mp3"`,
  };
  if (download) await logActivity(user.id, "recording_download", `call ${rec.callId}`);

  let start = 0, end = size - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    status = 206;
  }
  const chunks: Buffer[] = [];
  // GridFS treats end as exclusive
  for await (const chunk of audioBucket().openDownloadStream(rec.fileId, { start, end: end + 1 })) chunks.push(chunk);
  headers["Content-Length"] = String(end - start + 1);
  return new Response(new Uint8Array(Buffer.concat(chunks)), { status, headers });
}
