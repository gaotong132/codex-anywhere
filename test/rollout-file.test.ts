import assert from 'node:assert/strict';
import test from 'node:test';
import type { FileHandle } from 'node:fs/promises';
import { readCacheTail, readCompleteRows } from '../src/connector/rollout-file.js';

function shortReads(input: Buffer) {
  return { async read(buffer: Buffer, offset: number, length: number, position: number) {
    return { bytesRead: input.copy(buffer, offset, position, position + Math.min(3, length)) };
  } } as FileHandle;
}

test('short reads preserve UTF-8 records, partial boundaries and exact cache signatures', async () => {
  const record = { type: 'event_msg', payload: { message: 'alpha 中' } };
  const complete = Buffer.from('prefix\n' + JSON.stringify(record) + '\n');
  const input = Buffer.concat([complete, Buffer.from('{"unfinished"')]);
  const handle = shortReads(input);
  const window = await readCompleteRows(handle, 1, input.length, true);
  assert.deepEqual(window.rows, [record]);
  assert.equal(window.parsedOffset, complete.length);
  assert.equal(window.firstCompleteOffset, 7);
  assert.deepEqual(await readCacheTail(handle, input.length, 13), input.subarray(-13));
});

test('a truncated rollout cannot publish a partial scan as a completed read', async () => {
  const handle = shortReads(Buffer.from('{}\n'));
  await assert.rejects(readCompleteRows(handle, 0, 100, false), /rollout_file_changed/);
  await assert.rejects(readCacheTail(handle, 4), /rollout_file_changed/);
});
