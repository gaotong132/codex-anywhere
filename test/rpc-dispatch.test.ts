import assert from 'node:assert/strict';
import test from 'node:test';
import { CodexAppServer } from '../src/connector/codex-app-server.js';
import { safeSend } from '../src/shared/protocol.js';

test('inbound requests cannot settle outbound RPCs with the same numeric ID', async () => {
  const codex = new CodexAppServer();
  const writes: Record<string, unknown>[] = [];
  codex.writeRpc = (message) => { writes.push(message); };
  const requests: Record<string, unknown>[] = [];
  codex.handleServerRequest = (message) => { requests.push(message); };
  const response = codex.rpcRaw('thread/read', {}, 1000);
  const id = writes[0].id;
  codex.handleLine(JSON.stringify({ id, method: 'item/commandExecution/requestApproval', params: { command: 'echo test' } }));
  assert.equal(requests.length, 1);
  assert.equal(codex.pending.size, 1);
  for (const line of ['null', '[]', '1', '"text"', '{', JSON.stringify({ id })]) {
    assert.doesNotThrow(() => codex.handleLine(line));
  }
  assert.equal(codex.pending.size, 1);
  codex.handleLine(JSON.stringify({ id, result: { thread: { id: 'correct-task' } } }));
  assert.deepEqual(await response, { thread: { id: 'correct-task' } });
  assert.equal(codex.pending.size, 0);
});

test('a socket that closes during send does not throw from relay routing or heartbeat', () => {
  const socket = { OPEN: 1, readyState: 1, send() { throw new Error('socket_closed'); } };
  assert.equal(safeSend(socket, { type: 'presence' }), false);
  assert.equal(safeSend(undefined, { type: 'presence' }), false);
});

test('a failed write, timeout and runtime exit each settle only their own outstanding RPCs', async () => {
  const codex = new CodexAppServer();
  const ids: number[] = [];
  codex.writeRpc = message => {
    ids.push(message.id);
    if (message.method === 'broken') throw new Error('write failed');
  };
  const first = codex.rpcRaw('first');
  await assert.rejects(codex.rpcRaw('broken'), /write failed/);
  const timeout = codex.rpcRaw('slow', {}, 5);
  const keepAlive = setTimeout(() => {}, 500);
  try { await assert.rejects(timeout, /RPC timeout: slow/); }
  finally { clearTimeout(keepAlive); }
  codex.handleLine(JSON.stringify({ id: ids[2], result: 'late reply' }));
  assert.equal(codex.pending.size, 1);
  codex.child = {} as any;
  codex.handleExit(new Error('lost runtime'));
  await assert.rejects(first, /lost runtime/);
  assert.equal(codex.pending.size, 0);
  const next = codex.rpcRaw('new');
  codex.handleLine(JSON.stringify({ id: ids[0], result: 'stale' }));
  codex.handleLine(JSON.stringify({ id: ids[3], result: false }));
  assert.equal(await next, false);
});
