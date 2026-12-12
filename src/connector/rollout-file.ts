import type { Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { readFileRange } from './bounded-file.js';

export type RolloutRow = Record<string, any>;
export type CompleteRows = {
  rows: RolloutRow[]; parsedOffset: number; firstCompleteOffset: number; recoveredLeadingRow?: boolean;
};

export function rolloutIdentity(info: Stats) {
  return `${info.dev}:${info.ino}:${info.birthtimeMs}`;
}

export function rolloutSignature(info: Stats) {
  return `${rolloutIdentity(info)}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
}

export function readCacheTail(handle: FileHandle, size: number, limit = 512) {
  return readFileRange(handle, Math.max(0, size - limit), size, 'rollout');
}

export async function readCompleteRows(
  handle: FileHandle, start: number, end: number, dropLeadingPartial: boolean,
): Promise<CompleteRows> {
  const length = Math.max(0, end - start);
  if (!length) return { rows: [], parsedOffset: start, firstCompleteOffset: start };
  const data = await readFileRange(handle, start, end, 'rollout');
  let begin = 0;
  const recoveredRows: RolloutRow[] = [];
  if (dropLeadingPartial) {
    const firstNewline = data.indexOf(0x0a);
    if (firstNewline < 0) return { rows: [], parsedOffset: start, firstCompleteOffset: end };
    recoveredRows.push(...recoverGeneratedImageRows(data.subarray(0, firstNewline).toString('utf8')));
    begin = firstNewline + 1;
  }
  const firstCompleteOffset = start + begin;
  const lastNewline = data.lastIndexOf(0x0a);
  if (lastNewline < begin) {
    return { rows: recoveredRows, parsedOffset: firstCompleteOffset, firstCompleteOffset,
      recoveredLeadingRow: recoveredRows.length > 0 };
  }
  const rows = recoveredRows.concat(data.subarray(begin, lastNewline + 1).toString('utf8')
    .split('\n').filter(Boolean).map(parseRow).filter((row): row is RolloutRow => Boolean(row)));
  return { rows, parsedOffset: start + lastNewline + 1, firstCompleteOffset,
    recoveredLeadingRow: recoveredRows.length > 0 };
}

export function parseRow(line: string): RolloutRow | null {
  try {
    const row = JSON.parse(line);
    return row && typeof row === 'object' && !Array.isArray(row) ? row : null;
  } catch { return null; }
}

export function recoverGeneratedImageRows(partialRow: string): RolloutRow[] {
  const rows: RolloutRow[] = [];
  const completedAt = /"completed_at_ms"\s*:\s*(\d{13})\b/.exec(partialRow);
  const pattern = /"(?:saved_path|savedPath)"\s*:\s*("(?:\\.|[^"\\])*")/g;
  for (const match of partialRow.matchAll(pattern)) {
    try {
      const savedPath = JSON.parse(match[1]);
      if (typeof savedPath === 'string' && /\.codex[\\/]generated_images[\\/]/i.test(savedPath)) {
        rows.push({
          type: 'event_msg',
          // Extension image events put completion time after the large image
          // result, so it survives a bounded read that drops the row's prefix.
          ...(completedAt
            ? { timestamp: new Date(Number(completedAt[1])).toISOString() }
            : {}),
          payload: { type: 'image_generation_end', status: 'completed', saved_path: savedPath },
        });
      }
    } catch { /* incomplete JSON string */ }
  }
  return rows;
}
