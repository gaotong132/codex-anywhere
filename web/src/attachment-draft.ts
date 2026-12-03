import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { MAX_MESSAGE_IMAGES } from '../../src/shared/user-image';
import type { PendingAttachment } from './app-types';
import { prepareAttachment } from './file-upload';
import { isUploadImage } from './image-utils';

function discardAttachment(attachment: PendingAttachment) {
  if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
}

export function copyAttachments(attachments: PendingAttachment[]) {
  return attachments.map(attachment => ({
    ...attachment,
    previewUrl: attachment.kind === 'image' ? URL.createObjectURL(attachment.file) : '',
  }));
}

/** Prepare one image at a time and keep selections in the order the user made them. */
export function createAttachmentPreparation(prepare = prepareAttachment, discard = discardAttachment) {
  let generation = 0;
  let queued = 0;
  let tail = Promise.resolve();
  return {
    invalidate() { generation++; queued = 0; tail = Promise.resolve(); },
    pending() { return queued > 0; },
    choose(files: File[], read: () => PendingAttachment[], apply: (values: PendingAttachment[]) => void,
      onError: (error: unknown) => void, isCurrent = () => true) {
      if (!files.length) return Promise.resolve();
      const version = generation;
      const current = () => version === generation && isCurrent();
      queued++;
      const work = tail.then(async () => {
        const prepared: PendingAttachment[] = [];
        let adopted = false;
        try {
          if (!current()) return;
          const draft = read();
          const images = files.every(isUploadImage);
          if (!images && (files.length !== 1 || draft.some(item => item.kind === 'image'))) throw new Error('attachment_batch_files');
          if (images && draft.some(item => item.kind === 'file')) throw new Error('attachment_batch_files');
          if (images && draft.length + files.length > MAX_MESSAGE_IMAGES) throw new Error('attachment_batch_limit');
          for (const file of files) {
            if (!current()) return;
            prepared.push(await prepare(file));
          }
          if (!current()) return;
          apply(images ? [...read(), ...prepared] : prepared);
          adopted = true;
        } catch (error) {
          if (current()) onError(error);
        } finally {
          if (!adopted) prepared.forEach(discard);
          if (version === generation) queued--;
        }
      });
      tail = work.catch(() => {});
      return work;
    },
  };
}

export function useAttachmentDraft() {
  const [attachments, setValue] = useState<PendingAttachment[]>([]);
  const [preparing, setPreparing] = useState(false);
  const draft = useRef(attachments);
  const [preparation] = useState(createAttachmentPreparation);
  const commit = useCallback((value: SetStateAction<PendingAttachment[]>) => {
    const previous = draft.current;
    const next = typeof value === 'function' ? value(previous) : value;
    draft.current = next;
    for (const item of previous) if (!next.includes(item)) discardAttachment(item);
    setValue(next);
  }, []);
  const invalidate = useCallback(() => {
    preparation.invalidate();
    setPreparing(false);
  }, [preparation]);
  const setAttachments = useCallback((value: SetStateAction<PendingAttachment[]>) => {
    invalidate();
    commit(value);
  }, [invalidate, commit]);
  const remove = useCallback((attachment: PendingAttachment) => {
    commit(current => current.filter(item => item !== attachment));
  }, [commit]);
  const restore = useCallback((values: PendingAttachment[]) => {
    if (!preparation.pending() && !draft.current.length) commit(copyAttachments(values));
  }, [commit, preparation]);
  const choose = useCallback(async (files: File[], onError: (error: unknown) => void, isCurrent?: () => boolean) => {
    if (!files.length) return;
    setPreparing(true);
    try { await preparation.choose(files, () => draft.current, commit, onError, isCurrent); }
    finally { setPreparing(preparation.pending()); }
  }, [commit, preparation]);
  useEffect(() => () => {
    preparation.invalidate();
    draft.current.forEach(discardAttachment);
  }, [preparation]);
  return { attachments, setAttachments, choose, remove, restore, preparing, invalidate };
}
