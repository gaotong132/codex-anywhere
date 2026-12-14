import { createHash } from 'node:crypto';
import { lstat, open, opendir, realpath, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { readFileRange } from './bounded-file.js';
import { parseRow, rolloutIdentity } from './rollout-file.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAME = /^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-([0-9a-f-]{36})(?:_([0-9a-f-]{36}))?\.jsonl$/;
const LINK = /^rollout:v1:base:([0-9a-f]{32}):(\d{1,16})$/;
const MAX_DEPTH = 16;
const HEADER_BYTES = 256 * 1024;
type Segment = { handle: FileHandle; end: number; id: string; tag: string; ordinal: number };

// Reverting a paginated thread keeps the thread ID and assigns a new rollout
// ID. A history_base points at a prefix of the previous file, never its tail.
// Restrict local reads to the same owner's canonical, uncompressed files.
async function readMetadata(handle: FileHandle, end: number, threadId: string) {
  const bytes = await readFileRange(handle, 0, Math.min(HEADER_BYTES, end), 'rollout');
  const newline = bytes.indexOf(10);
  if (newline < 0) return;
  const row = parseRow(bytes.subarray(0, newline).toString('utf8'));
  const meta = row?.payload;
  if (row?.type !== 'session_meta' || meta?.id !== threadId || meta.history_mode !== 'paginated'
    || meta.attached_thread || meta.subagent_history_start_ordinal != null) return;
  return meta;
}

async function historyBase(segment: Segment, threadId: string) {
  const base = (await readMetadata(segment.handle, segment.end, threadId))?.history_base;
  if (!base || typeof base.thread_id !== 'string' || !UUID.test(base.thread_id)
    || !Number.isSafeInteger(base.end_byte_offset) || base.end_byte_offset <= 0
    || !Number.isSafeInteger(base.end_ordinal_exclusive) || base.end_ordinal_exclusive <= 0
    || base.end_ordinal_exclusive >= segment.ordinal) return;
  return { id: base.thread_id as string, end: base.end_byte_offset as number,
    ordinal: base.end_ordinal_exclusive as number };
}

// UUIDv7 gives the creation day. Check adjacent local dates for time zones
// and midnight crossings without recursively indexing the sessions folder.
async function findSource(active: string, threadId: string, id: string) {
  const day = dirname(await realpath(active));
  const root = dirname(dirname(dirname(day)));
  if (basename(root) !== 'sessions' || !/^\d{4}[\\/]\d\d[\\/]\d\d$/.test(relative(root, day))) return;
  const time = Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);
  const folders = new Set([day]);
  for (const delta of [0, -1, 1]) {
    const date = new Date(time + delta * 86_400_000).toISOString().slice(0, 10);
    folders.add(join(root, ...date.split('-')));
  }
  for (const folder of folders) {
    if (await realpath(folder).catch(() => '') !== folder) continue;
    let scanned = 0;
    for await (const entry of await opendir(folder)) {
      if (++scanned > 4096) break;
      if (!entry.isFile()) continue;
      const match = NAME.exec(entry.name);
      if (match?.[1] === threadId && (match[2] || match[1]) === id) return join(folder, entry.name);
    }
  }
}

async function previousSegment(
  active: string, threadId: string, current: Segment, visited: Set<string>,
): Promise<Segment | undefined> {
  const base = await historyBase(current, threadId);
  if (!base || visited.has(base.id)) return;
  const source = await findSource(active, threadId, base.id);
  if (!source) return;
  const info = await lstat(source);
  if (!info.isFile() || info.size < base.end) return;
  const handle = await open(source, 'r');
  let keep = false;
  try {
    const identity = rolloutIdentity(info);
    if (rolloutIdentity(await handle.stat()) !== identity || (await realpath(source)) !== source) return;
    if ((await readFileRange(handle, base.end - 1, base.end, 'rollout'))[0] !== 10) return;
    const tag = createHash('sha256').update(JSON.stringify([current.tag, base, identity])).digest('hex').slice(0, 32);
    const meta = await readMetadata(handle, base.end, threadId);
    if (!meta || (meta.history_base && !(meta.history_base.end_ordinal_exclusive < base.ordinal))) return;
    keep = true;
    return { ...base, tag, handle };
  } finally { if (!keep) await handle.close(); }
}

type Page = { nextCursor: string | null; truncated: boolean };

// A browser cursor only identifies a reachable segment and an offset. Rebuild
// the chain from the selected thread on every older read, including reconnect.
export async function readLinkedPage<T extends Page>(
  path: string, threadId: string, active: FileHandle, size: number, cursor: string | null | undefined,
  read: (handle: FileHandle, size: number, cursor?: string | null, tag?: string) => Promise<T>,
): Promise<T> {
  const name = NAME.exec(basename(path));
  if (name?.[1] !== threadId || !UUID.test(threadId) || !name[2] || !UUID.test(name[2])) {
    return read(active, size, cursor);
  }
  const target = LINK.exec(cursor || '');
  if (cursor?.startsWith('rollout:v1:base:') && !target) throw new Error('invalid_rollout_cursor');
  let segment: Segment = { handle: active, id: name[2], ordinal: Infinity, end: size, tag: name[2] };
  const visited = new Set<string>();
  try {
    for (;;) {
      visited.add(segment.id);
      const selected = !target || target[1] === segment.tag;
      let page: T | undefined;
      if (selected) {
        const local = target ? 'rollout:v1:' + target[2] : cursor;
        page = await read(segment.handle, segment.end, local, target ? segment.tag : undefined);
        if (page.nextCursor) {
          if (target) page.nextCursor = page.nextCursor.replace('rollout:v1:', `rollout:v1:base:${segment.tag}:`);
          return page;
        }
      }
      const previous = visited.size < MAX_DEPTH
        ? await previousSegment(path, threadId, segment, visited).catch(error => {
          if (['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].includes(error.code)) return undefined;
          throw error;
        }) : undefined;
      if (!previous) {
        if (page) return page;
        throw new Error('invalid_rollout_cursor');
      }
      if (segment.handle !== active) await segment.handle.close();
      segment = previous;
      if (page) {
        page.nextCursor = `rollout:v1:base:${segment.tag}:${segment.end}`;
        page.truncated = true;
        return page;
      }
    }
  } finally { if (segment.handle !== active) await segment.handle.close(); }
}
