import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { userImageAttachments } from '../src/shared/user-image.js';
import { mapTurns } from '../src/connector/app-server-history.js';
import { internals as rollout, readRolloutTail } from '../src/connector/rollout-tail.js';
import { ownsPendingSubmission, canStopOwnedTurn } from '../web/src/app-utils.js';
import { buildImageMessage, getClipboardImages } from '../web/src/image-utils.js';
import { historyItems, mergeHistorySnapshot } from '../web/src/history-utils.js';
import { uploadImages } from '../web/src/file-upload.js';
test('pending Desktop or undiscovered delivery cannot expose a connector stop before native acknowledgement', () => {
  for (const mode of ['desktop', undefined] as const) {
    const owned = ownsPendingSubmission(true, mode);
    assert.equal(canStopOwnedTurn(owned, owned ? 'selected' : null, 'selected'), false);
  }
  assert.equal(ownsPendingSubmission(true, 'headless'), true);
  assert.equal(ownsPendingSubmission(false, 'desktop'), true);
});
test('native user image history retains original path without leaking inline image bytes', () => {
  const native = [{ type: 'text', text: 'Look' }, { type: 'localImage', path: 'C:/uploads/test.png' }];
  const canonical = [{ type: 'input_text', text: '<image name=[Image #1] path="C:/uploads/test.png">' },
    { type: 'input_image', image_url: 'data:image/png;base64,PRIVATE' }, { type: 'input_text', text: '</image>' }];
  assert.deepEqual(userImageAttachments(native), userImageAttachments(canonical));
  const turns = mapTurns([{ id: 'turn', items: [{ type: 'userMessage', content: native }] }]);
  assert.equal(turns[0].items[0].attachment.path, 'C:/uploads/test.png');
  assert.equal(turns[0].items[0].text, 'Look');
  assert.deepEqual(userImageAttachments([{ type: 'input_image', image_url: 'data:image/png;base64,PRIVATE' }]), []);
});

const images = ['第一张.png', 'second.webp'].map((name, index) => ({
  name, path: index ? '/uploads/b&c.webp' : '/uploads/a.png', mimeType: index ? 'image/webp' : 'image/png', size: 1,
}));
const attachments = images.map(({ name, path }) => ({ name, path }));

test('a batch persists ordered names and paths in app-server and mirrored rollout history', async t => {
  const { turnText } = buildImageMessage('Compare', images, true);
  const content = [{ type: 'text', text: turnText }, ...images.map(({ path }) => ({ type: 'localImage', path }))];
  const native = mapTurns([{ id: 'turn', items: [{ type: 'userMessage', content }] }]);
  assert.deepEqual(native[0].items[0].attachments, attachments);
  const directory = await mkdtemp(join(tmpdir(), 'anywhere-user-images-'));
  t.after(() => rm(directory, { recursive: true }));
  const filePath = join(directory, 'rollout.jsonl');
  await writeFile(filePath, [
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [
      { type: 'input_text', text: turnText },
      { type: 'input_image', image_url: 'data:image/png;base64,PRIVATE' },
    ] } },
    { type: 'event_msg', payload: { type: 'user_message', message: turnText, local_images: images.map(({ path }) => path) } },
  ].map(row => JSON.stringify(row)).join('\n') + '\n');
  for (const paged of [false, true]) {
    const rollout = await readRolloutTail({ filePath, threadId: 'user-image-test', paged });
    const items = historyItems(rollout.turns, rollout.source);
    assert.equal(items.length, 1);
    assert.equal(items[0].text, 'Compare');
    assert.deepEqual(items[0].attachments, attachments);
    assert.doesNotMatch(JSON.stringify(rollout), /PRIVATE|base64/);
  }
  const fallback = buildImageMessage('Compare', images);
  assert.match(fallback.turnText, /inspect these local files/);
  assert.deepEqual(userImageAttachments(fallback.turnText), attachments);
});

test('history hydration matches the entire image batch and keeps identical text with different images', () => {
  const old = { id: 'old', kind: 'user' as const, text: 'Compare', historyTurnId: 'previous', attachments: [...attachments].reverse() };
  const sending = { id: 'sending', kind: 'user' as const, text: 'Compare', transient: true, attachments };
  const shown = mergeHistorySnapshot([old, sending],
    [old, { ...sending, id: 'persisted', transient: false, historyTurnId: 'next' }], new Set(['previous', 'next']));
  assert.deepEqual(shown.map(({ id, attachments }) => ({ id, attachments })), [
    { id: 'old', attachments: old.attachments }, { id: 'sending', attachments },
  ]);
});

test('text-only Desktop delivery restores both screenshots from mirrored delegation output', () => {
  const { turnText } = buildImageMessage('Compare uploaded screenshots', images);
  const escaped = turnText.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const output = `<codex_delegation><source_thread_id>source-fixture</source_thread_id><input>${escaped}</input></codex_delegation>`;
  const item = { type: 'function_call_output', name: 'send_message_to_thread', output };
  const projected = rollout.mapRolloutRows([
    { type: 'response_item', payload: item },
    { type: 'event_msg', payload: { type: 'item_completed', item: { ...item, type: 'FunctionCallOutput' } } },
  ]);
  assert.equal(projected.length, 1);
  const native = mapTurns([{ id: 'fixture', items: [{ ...item, type: 'FunctionCallOutput' }] }])[0].items;
  for (const items of [projected, native]) {
    assert.equal(items[0].text, 'Compare uploaded screenshots');
    assert.deepEqual(items[0].attachments, attachments);
    assert.equal(items[0].contexts[0].kind, 'delegation');
  }
});

test('clipboard keeps every image file in either browser representation', () => {
  const files = images.map(({ name, mimeType }) => new File(['x'], name, { type: mimeType }));
  const items = files.map(file => ({ kind: 'file', type: file.type, getAsFile: () => file }));
  assert.deepEqual(getClipboardImages({ items, files } as unknown as DataTransfer), files);
  assert.deepEqual(getClipboardImages({ items: [], files } as unknown as DataTransfer), files);
});

test('image upload stops at the first rejected file and never transmits the remaining images', async () => {
  const files = [...images, images[0]].map(({ name, mimeType }) => ({
    kind: 'image' as const, file: new File(['x'], name, { type: mimeType }), previewUrl: '',
  }));
  const calls: unknown[] = [];
  await assert.rejects(uploadImages(files, async <T>(action: string, payload: Record<string, unknown>) => {
    assert.equal(action, 'attachment.upload');
    calls.push(payload.name);
    if (calls.length === 2) throw Error('rejected image');
    return images[0] as T;
  }, () => {}, () => true), /rejected image/);
  assert.deepEqual(calls, images.map(({ name }) => name));
});
