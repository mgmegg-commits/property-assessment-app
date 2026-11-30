/**
 * The backup file is a plain .tar archive (POSIX ustar), which a Mac or
 * Windows opens with a double-click. Written and read here as streams, so a
 * backup of many gigabytes of photos never has to fit in memory.
 *
 * Only what the backup needs: regular files with short names. Other entries
 * (folders, extended headers another tool may add) are skipped when reading.
 */

const BLOCK = 512;

const octal = (value: number, width: number) => value.toString(8).padStart(width - 1, "0") + "\0";

/** The 512-byte header for a file of `size` bytes. */
export function tarHeader(name: string, size: number, modified: Date = new Date()): Buffer {
  if (Buffer.byteLength(name) > 100) throw new Error(`Name too long for the backup archive: ${name}`);
  if (size > 0o77777777777) throw new Error(`File too large for the backup archive: ${name}`);
  const header = Buffer.alloc(BLOCK, 0);
  header.write(name, 0, 100, "utf8");
  header.write(octal(0o644, 8), 100, "ascii"); // mode
  header.write(octal(0, 8), 108, "ascii"); // uid
  header.write(octal(0, 8), 116, "ascii"); // gid
  header.write(octal(size, 12), 124, "ascii");
  header.write(octal(Math.floor(modified.getTime() / 1000), 12), 136, "ascii");
  header.write("        ", 148, "ascii"); // checksum, counted as spaces
  header.write("0", 156, "ascii"); // a regular file
  header.write("ustar\0", 257, "ascii");
  header.write("00", 263, "ascii");
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(octal(sum, 7) + " ", 148, "ascii");
  return header;
}

/** Zeros after a file's bytes, up to the next 512-byte block. */
export const tarPadding = (size: number): Buffer => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK, 0);

/** Two empty blocks end the archive. */
export const tarEnd = (): Buffer => Buffer.alloc(BLOCK * 2, 0);

export class TarError extends Error {}

export interface TarEntry {
  name: string;
  size: number;
}

/** Where an entry's bytes go, in order. */
export interface TarSink {
  write(chunk: Buffer): Promise<void> | void;
  end(): Promise<void> | void;
}

const readOctal = (block: Buffer, start: number, width: number): number => {
  const text = block.toString("ascii", start, start + width).replace(/\0.*$/s, "").trim();
  if (text && !/^[0-7]+$/.test(text)) throw new TarError("This file isn't a backup archive (.tar).");
  return text ? parseInt(text, 8) : 0;
};

function readHeader(block: Buffer): (TarEntry & { type: string }) | null {
  if (block.every((byte) => byte === 0)) return null;
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : block[i]!;
  if (sum !== readOctal(block, 148, 8)) throw new TarError("This file isn't a backup archive (.tar), or it's damaged.");
  const nul = (start: number, width: number) => block.toString("utf8", start, start + width).replace(/\0.*$/s, "");
  const prefix = block.toString("ascii", 257, 262) === "ustar" ? nul(345, 155) : "";
  return { name: prefix ? `${prefix}/${nul(0, 100)}` : nul(0, 100), size: readOctal(block, 124, 12), type: String.fromCharCode(block[156] || 48) };
}

/**
 * Reads an archive from `source`, calling `onEntry` for each regular file;
 * the sink it returns (or null, to skip the file) receives the file's bytes.
 */
export async function readTar(source: AsyncIterable<Buffer | string>, onEntry: (entry: TarEntry) => Promise<TarSink | null> | TarSink | null): Promise<void> {
  let pending: Buffer = Buffer.alloc(0);
  let state: "header" | "body" | "padding" | "done" = "header";
  let remaining = 0;
  let padding = 0;
  let sink: TarSink | null = null;

  for await (const piece of source) {
    const chunk = typeof piece === "string" ? Buffer.from(piece) : piece;
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    for (;;) {
      if (state === "done") break;
      if (state === "header") {
        if (pending.length < BLOCK) break;
        const header = readHeader(pending.subarray(0, BLOCK));
        pending = pending.subarray(BLOCK);
        if (!header) { state = "done"; break; }
        remaining = header.size;
        padding = tarPadding(header.size).length;
        sink = header.type === "0" ? await onEntry({ name: header.name, size: header.size }) : null;
        state = "body";
      }
      if (state === "body") {
        if (remaining > 0) {
          if (!pending.length) break;
          const part = pending.subarray(0, Math.min(remaining, pending.length));
          pending = pending.subarray(part.length);
          remaining -= part.length;
          if (sink) await sink.write(part);
          if (remaining > 0) break;
        }
        if (sink) await sink.end();
        sink = null;
        state = "padding";
      }
      if (state === "padding") {
        const skip = Math.min(padding, pending.length);
        pending = pending.subarray(skip);
        padding -= skip;
        if (padding > 0) break;
        state = "header";
      }
    }
  }
  if (state !== "done" && (state !== "header" || pending.length)) throw new TarError("The backup archive ended early. It may not have uploaded completely; try again.");
}
