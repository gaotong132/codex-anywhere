import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CodexAppServer } from '../src/connector/codex-app-server.js';
import { readRolloutTail } from '../src/connector/rollout-tail.js';
import type { BridgeRequest } from '../web/src/bridge-request-manager.js';
import { loadHistoryPage, loadOlderHistory } from '../web/src/history-page-loader.js';

const threadId = '018cc251-f400-7000-8000-000000000001'; // 2024-01-01 UTC
const first = '018cc251-f400-7000-8000-000000000002';
const second = '018cc251-f400-7000-8000-000000000003';
const row = (type: string, payload: object) => JSON.stringify({ type, payload }) + '\n';
const meta = (base?: object, id = threadId) =>
  row('session_meta', { id, history_mode: 'paginated', history_base: base });
const link = (id: string, prefix: string, ordinal = 10) =>
  ({ thread_id: id, end_byte_offset: Buffer.byteLength(prefix), end_ordinal_exclusive: ordinal });
const user = (id: string, message: string) => row('event_msg', { type: 'task_started', turn_id: id })
  + row('event_msg', { type: 'user_message', message });
const rootPrefix = meta() + user('a', '保留的提问')
  + row('event_msg', { type: 'agent_message', phase: 'commentary', message: 'earlier progress' })
  + row('event_msg', { type: 'task_complete', turn_id: 'a', last_agent_message: 'done' });

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'anywhere-linked-history-'));
  t.after(() => rm(dir, { recursive: true }));
  const day = (month: string) => join(dir, 'sessions', '2024', month, '01');
  await mkdir(day('01'), { recursive: true });
  await mkdir(day('02'), { recursive: true });
  const original = join(day('01'), `rollout-2024-01-01T00-00-01-${threadId}.jsonl`);
  const previous = join(day('01'), `rollout-2024-01-01T12-00-00-${threadId}_${first}.jsonl`);
  const active = join(day('02'), `rollout-2024-02-01T12-00-00-${threadId}_${second}.jsonl`);
  await writeFile(original, rootPrefix + user('discarded', 'discarded message'));
  await writeFile(active, meta(link(threadId, rootPrefix)) + user('b', 'replacement'));
  const page = (cursor?: string | null) => readRolloutTail({ filePath: active, threadId, paged: true, cursor });
  return { original, previous, active, page };
}

test('a reverted chat keeps its visible prefix across reconnect without restoring discarded messages', async t => {
  const { active, original } = await fixture(t);
  const connect = () => {
    const app = new CodexAppServer();
    app.ensureStarted = async () => {};
    app.listSessions = async () => {
      app.sessionMetadata.set(threadId, { path: active, cwd: tmpdir(), canAcceptDirectInput: false });
      return [];
    };
    app.rpcRaw = async () => { throw new Error('must not lose commentary to summaries'); };
    return (async (_action, payload) => app.listSessionTurns(threadId, payload)) as BridgeRequest;
  };
  const current = await loadHistoryPage(connect(), threadId, null, 6);
  const cursor = current.page.nextCursor!;
  assert.match(cursor, /^rollout:v1:base:[a-f0-9]{32}:\d+$/);
  assert.ok(current.page.truncated);
  assert.deepEqual(current.items.map(i => i.text), ['replacement']);
  await appendFile(original, user('later', 'unrelated after cutoff'));
  const request = connect();
  const batch = await loadOlderHistory(current.items, cursor, c => loadHistoryPage(request, threadId, c, 6));
  assert.equal(batch?.nextCursor, null);
  assert.deepEqual(batch?.timeline(current.items).map(i => i.text), ['保留的提问', 'earlier progress', 'done', 'replacement']);
});

test('repeated reverts use distinct source IDs, offsets and bounded pages', async t => {
  const { page, previous, active } = await fixture(t);
  const middle = meta(link(threadId, rootPrefix))
    + Array.from({ length: 60 }, (_, i) => user('turn-' + i, i + '-' + 'x'.repeat(12000))).join('');
  await writeFile(previous, middle + user('hidden', 'discarded message'));
  await writeFile(active, meta(link(first, middle, 200)) + user('current', 'active'));
  let cursor = (await page()).nextCursor;
  const seen = new Set<string>();
  const users: string[] = [];
  while (cursor) {
    assert.ok(!seen.has(cursor) && seen.size < 8);
    seen.add(cursor);
    const older = await page(cursor);
    users.unshift(...older.turns.flatMap(turn => turn.items.filter(i => i.type === 'userMessage').map(i => i.turnId!)));
    cursor = older.nextCursor;
  }
  assert.ok(seen.size >= 3);
  assert.deepEqual(users, ['a', ...Array.from({ length: 60 }, (_, i) => 'turn-' + i)]);
});

test('a cursor cannot pass a cutoff, cross a replacement or name a file', async t => {
  const { page, original } = await fixture(t);
  const cursor = (await page()).nextCursor!;
  for (const value of ['0', String(Buffer.byteLength(rootPrefix) + 1), '../other.jsonl']) {
    await assert.rejects(page(cursor.replace(/:\d+$/, ':' + value)), /invalid_rollout_cursor/);
  }
  await rename(original, original + '.old');
  await writeFile(original, rootPrefix);
  await assert.rejects(page(cursor), /invalid_rollout_cursor/);
});

test('reject foreign, circular, missing, truncated and non-row history links without losing current messages', async t => {
  const { page, active, original } = await fixture(t);
  const base = link(threadId, rootPrefix);
  for (const bad of [
    { ...base, thread_id: '../other' }, { ...base, thread_id: second }, { ...base, thread_id: first },
    { ...base, end_byte_offset: base.end_byte_offset - 1 }, { ...base, end_byte_offset: 99999 },
    { ...base, end_ordinal_exclusive: 0 },
  ]) {
    await writeFile(active, meta(bad) + user('b', 'replacement'));
    const result = await page();
    assert.equal(result.nextCursor, null);
    assert.equal(result.turns[0]?.items[0]?.text, 'replacement');
  }
  const other = meta(undefined, first) + user('other', 'unrelated');
  await writeFile(original, other);
  await writeFile(active, meta(link(threadId, other)) + user('b', 'replacement'));
  assert.equal((await page()).nextCursor, null);
});
