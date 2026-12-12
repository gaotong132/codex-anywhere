import assert from 'node:assert/strict';
import test from 'node:test';
import { InFlightReads } from '../src/connector/inflight-reads.js';
import { CodexAppServer } from '../src/connector/codex-app-server.js';

test('read sharing ends on failure, and an obsolete read cannot evict its successor', async () => {
  const reads = new InFlightReads<number>();
  let calls = 0;
  const run = () => reads.run('key', async () => ++calls);
  const first = run();
  assert.equal(run(), first);
  assert.equal(await reads.run('other', async () => 42), 42);
  assert.equal(await first, 1);
  await assert.rejects(reads.run('key', async () => { throw new Error('failed'); }), /failed/);
  let release!: (value: number) => void;
  const old = reads.run('key', () => new Promise(resolve => { release = resolve; }));
  reads.clear();
  let finish!: (value: number) => void;
  const fresh = reads.run('key', () => new Promise(resolve => { finish = resolve; }));
  release(10);
  await old;
  assert.equal(run(), fresh);
  finish(20);
  assert.equal(await fresh, 20);
  assert.equal(await run(), 2);
});

test('a list captured before deletion cannot repopulate metadata or consume the next refresh', async () => {
  const app = new CodexAppServer();
  app.ensureStarted = async () => {};
  let calls = 0;
  let complete!: (value: unknown) => void;
  app.rpcRaw = async <T>(method: string) => {
    if (method === 'thread/read') return { thread: { id: 'old', cwd: process.cwd(), status: { type: 'idle' } } } as T;
    if (method === 'thread/delete') return {} as T;
    assert.equal(method, 'thread/list');
    if (++calls > 1) return { data: [] } as T;
    return await new Promise<T>(resolve => { complete = value => resolve(value as T); });
  };
  const pending = app.listSessions();
  await Promise.resolve();
  await app.deleteSession('old');
  const fresh = app.listSessions();
  complete({ data: [{ id: 'old', cwd: process.cwd(), path: 'old.jsonl' }] });
  await pending;
  assert.deepEqual(await fresh, []);
  assert.equal(calls, 2);
  assert.equal(app.sessionMetadata.has('old'), false);
});
