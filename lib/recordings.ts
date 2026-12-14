import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { ObjectId } from "mongodb";
import { audioBucket, recordings } from "./db";
import { telnyx } from "./telnyx";

/** Download the MP3 into MongoDB (GridFS). Telnyx links expire after 10 minutes,
 *  so a retry requests a fresh one. */
export async function saveRecordingAudio(id: ObjectId, fresh = false) {
  const rec = await recordings().findOne({ _id: id, fileId: null });
  if (!rec) return;
  try {
    let url: string | null | undefined = rec.sourceUrl;
    if (fresh || !url) {
      const r = await telnyx(`/recordings/${encodeURIComponent(rec.telnyxRecordingId)}`);
      url = r.data?.download_urls?.mp3;
      // an extra WAV copy: remove its row, but only if this call already has a saved recording
      if (!url && r.data?.download_urls?.wav && (await recordings().findOne({ callId: rec.callId, status: "saved" }))) {
        await recordings().deleteOne({ _id: id, fileId: null });
        return;
      }
    }
    if (!url) throw new Error("No download link returned");
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    const audio = Buffer.from(await res.arrayBuffer());
    if (!audio.length) throw new Error("Downloaded file is empty");

    const upload = audioBucket().openUploadStream(`call-${rec.callId}.mp3`, { metadata: { callId: rec.callId, recordingId: id } });
    await pipeline(Readable.from([audio]), upload);
    const r = await recordings().updateOne(
      { _id: id, fileId: null },
      { $set: { fileId: upload.id, sizeBytes: audio.length, status: "saved", error: null, sourceUrl: null } },
    );
    if (!r.modifiedCount) await audioBucket().delete(upload.id); // another request already saved it
  } catch (e: any) {
    await recordings().updateOne({ _id: id, fileId: null }, { $set: { status: "failed", error: String(e.message).slice(0, 500) } });
  }
}
