/**
 * Small voice-memo-like MP4 files for the browser tests, laid out like a real
 * Voice Memos file: ftyp, filler media data, then moov with the movie header,
 * a track whose udta › tsrp holds the transcript JSON, and udta › date.
 * They aren't playable; nothing in the app plays them. Ported from v1
 * tests/helpers/fakeMedia.mjs at caaa513.
 */
const MP4_EPOCH_OFFSET_S = 2082844800;

function box(type: string, ...payloads: Buffer[]): Buffer {
  const body = Buffer.concat(payloads);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, "latin1");
  return Buffer.concat([header, body]);
}

const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };

function movieHeader(createdMs: number, durationSec: number): Buffer {
  const created = Math.round(createdMs / 1000) + MP4_EPOCH_OFFSET_S;
  const timescale = 1000;
  return box("mvhd", Buffer.from([0, 0, 0, 0]), u32(created), u32(created), u32(timescale), u32(durationSec * timescale), Buffer.alloc(80));
}

export interface Word { text: string; start: number; end: number }

/** Voice Memos' transcript JSON: words alternate with indexes into a table of time ranges. */
function transcriptJson(words: Word[]) {
  return {
    locale: { identifier: "en_US" },
    attributedString: {
      runs: words.flatMap((w, i) => [w.text, i]),
      attributeTable: words.map((w) => ({ timeRange: [w.start, w.end] })),
    },
  };
}

/** Spreads each sentence's words evenly over its time span: [[text, start, end], …] -> words. */
export function wordsFromSentences(sentences: [string, number, number][]): Word[] {
  // Like Voice Memos, every word but the very first carries its leading space.
  return sentences.flatMap(([text, start, end], n) => {
    const parts = text.split(" ");
    const step = (end - start) / parts.length;
    return parts.map((part, i) => ({ text: `${i || n ? " " : ""}${part}`, start: start + i * step, end: start + (i + 1) * step }));
  });
}

/** A voice memo that started at `startedMs` (also written as its udta › date), `durationSec` long, with this transcript. */
export function voiceMemo({ startedMs, durationSec, sentences }: { startedMs: number; durationSec: number; sentences: [string, number, number][] }): Buffer {
  const ftyp = box("ftyp", Buffer.from("M4A "), u32(0), Buffer.from("M4A "));
  const track = box("trak", box("tkhd", Buffer.alloc(84)), box("udta", box("tsrp", Buffer.from(JSON.stringify(transcriptJson(wordsFromSentences(sentences)))))));
  const udta = box("udta", box("date", Buffer.from(new Date(startedMs).toISOString().replace(/\.\d{3}Z$/, "Z"))));
  const moov = box("moov", movieHeader(startedMs, durationSec), track, udta);
  const mdat = box("mdat", Buffer.alloc(4096, 7));
  return Buffer.concat([ftyp, mdat, moov]); // Voice Memos writes the media first
}

/** A copy of a test photo taken at another time: its camera time ("2026:11:03 09:00:20") rewritten, same length. */
export function retimedPhoto(jpeg: Buffer, from: string, to: string): Buffer {
  if (from.length !== to.length) throw new Error("Camera times must be the same length.");
  const text = jpeg.toString("latin1");
  if (!text.includes(from)) throw new Error(`No camera time ${from} in this photo.`);
  return Buffer.from(text.split(from).join(to), "latin1");
}
