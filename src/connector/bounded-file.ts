import type { Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';

export type FileSnapshot = ReturnType<typeof fileSnapshot>;

export function fileSnapshot(stats: Stats) {
  return { size: stats.size, mtimeMs: stats.mtimeMs, ctimeMs: stats.ctimeMs,
    dev: String(stats.dev), ino: String(stats.ino) };
}

export function sameFileSnapshot(left: FileSnapshot, right: FileSnapshot) {
  return left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs
    && left.dev === right.dev && left.ino === right.ino;
}

/** Fill exactly the caller's checked window, even when the OS returns short reads. */
export async function readFileRange(handle: FileHandle, start: number, end: number, errorPrefix: string) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    throw new Error(`${errorPrefix}_invalid_range`);
  }
  const bytes = Buffer.alloc(end - start);
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, start + offset);
    if (!bytesRead) throw new Error(`${errorPrefix}_file_changed`);
    offset += bytesRead;
  }
  return bytes;
}

/** Allocate only the checked size; never follow a growing file to EOF. */
export async function readBoundedFile(handle: FileHandle, maxBytes: number, errorPrefix: string, stats?: Stats) {
  const initial = stats || await handle.stat();
  if (!initial.isFile()) throw new Error(`${errorPrefix}_not_a_file`);
  if (!Number.isSafeInteger(initial.size) || initial.size < 0 || initial.size > maxBytes) {
    throw new Error(`${errorPrefix}_too_large`);
  }
  const bytes = await readFileRange(handle, 0, initial.size, errorPrefix);
  if (!sameFileSnapshot(fileSnapshot(initial), fileSnapshot(await handle.stat()))) {
    throw new Error(`${errorPrefix}_file_changed`);
  }
  return bytes;
}

export function decodePreviewText(bytes: Buffer, errorPrefix: string) {
  let content: string;
  try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error(`${errorPrefix}_encoding_invalid`); }
  if (content.includes('\0')) throw new Error(`${errorPrefix}_content_invalid`);
  return content;
}
