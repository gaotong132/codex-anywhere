import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_MESSAGE_IMAGES } from '../src/shared/user-image.js';
import { createAttachmentPreparation } from '../web/src/attachment-draft.js';
import type { PendingAttachment } from '../web/src/app-types.js';

const image = (name: string) => new File(['image'], name, { type: 'image/png' });
const result = (file: File): PendingAttachment => ({ kind: 'image', file, previewUrl: `blob:${file.name}` });
const nextTick = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture() {
  let draft: PendingAttachment[] = [];
  const pending: { file: File; resolve: () => void; reject: (error: Error) => void }[] = [];
  const discarded: PendingAttachment[] = [];
  const errors: unknown[] = [];
  const preparation = createAttachmentPreparation(file => new Promise((resolve, reject) => {
    pending.push({ file, resolve: () => resolve(result(file)), reject });
  }), value => discarded.push(value));
  const choose = (files: File[], isCurrent?: () => boolean) => preparation.choose(files,
    () => draft, value => { draft = value; }, error => errors.push(error), isCurrent);
  return { preparation, pending, discarded, errors, choose, read: () => draft };
}

test('multi-select and a paste arriving during preparation append every image in order', async () => {
  const f = fixture();
  const files = ['first.png', 'second.png', 'pasted.png'].map(image);
  const first = f.choose(files.slice(0, 2));
  const paste = f.choose(files.slice(2));
  await nextTick();
  for (const [index, file] of files.entries()) {
    assert.deepEqual(f.pending.map(selection => selection.file), files.slice(0, index + 1));
    assert.equal(f.pending[index].file, file);
    f.pending[index].resolve();
    await nextTick();
  }
  await Promise.all([first, paste]);
  assert.deepEqual(f.read(), files.map(result));
  assert.deepEqual(f.discarded, []);
  assert.equal(f.preparation.pending(), false);
});

test('a failed batch keeps the existing draft and releases previews already prepared for that batch', async () => {
  const f = fixture();
  const files = ['retained.png', 'ready.png', 'invalid.png'].map(image);
  const first = f.choose(files.slice(0, 1));
  await nextTick(); f.pending[0].resolve(); await first;
  const batch = f.choose(files.slice(1));
  await nextTick(); f.pending[1].resolve(); await nextTick();
  const error = Error('attachment_processing_failed');
  f.pending[2].reject(error);
  await batch;
  assert.deepEqual(f.read(), [result(files[0])]);
  assert.deepEqual(f.discarded, [result(files[1])]);
  assert.deepEqual(f.errors, [error]);
});

test('dialog close and session changes discard stale results while a fresh selection can proceed', async () => {
  const f = fixture();
  const files = ['cancelled.png', 'other-session.png', 'fresh.png'].map(image);
  const first = f.choose(files.slice(0, 1));
  await nextTick();
  f.preparation.invalidate();
  let current = true;
  const second = f.choose(files.slice(1, 2), () => current);
  await nextTick(); current = false;
  const third = f.choose(files.slice(2));
  f.pending[1].reject(Error('obsolete'));
  await second; await nextTick();
  f.pending[2].resolve(); await third;
  f.pending[0].resolve(); await first;
  assert.deepEqual(f.read(), [result(files[2])]);
  assert.deepEqual(f.discarded, [result(files[0])]);
  assert.deepEqual(f.errors, []);
});

test('oversized and mixed batches report errors before any file is processed', async () => {
  const f = fixture();
  await f.choose(Array.from({ length: MAX_MESSAGE_IMAGES + 1 }, (_, index) => image(`${index}.png`)));
  await f.choose([image('screen.png'), new File(['report'], 'report.pdf', { type: 'application/pdf' })]);
  assert.deepEqual(f.pending, []);
  assert.deepEqual(f.errors.map(error => (error as Error).message), ['attachment_batch_limit', 'attachment_batch_files']);
});
