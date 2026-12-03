import type { PendingAttachment } from './app-types';
import { formatBytes } from './image-utils';
import { ImageUploadProgress, type ImageUploadState } from './image-upload-progress';
import { t } from './i18n';

export function AttachmentDraftPreview({ attachments, remove, disabled, progress }: {
  attachments: PendingAttachment[];
  remove: (attachment: PendingAttachment) => void;
  disabled?: boolean;
  progress?: ImageUploadState;
}) {
  if (!attachments.length && !progress) return null;
  return <div className="attachment-draft">
    {attachments.length > 0 && <ul className="attachment-draft-list">
      {attachments.map(attachment => (
        <li className="image-preview" key={attachment.previewUrl || attachment.file.name}>
          {attachment.kind === 'image' ? <img src={attachment.previewUrl} alt="" />
            : <span className="attachment-file-icon" aria-hidden="true">▤</span>}
          <div className="image-preview-details">
            <strong title={attachment.file.name}>{attachment.file.name}</strong>
            <small>{formatBytes(attachment.file.size)}</small>
          </div>
          <button type="button" onClick={() => remove(attachment)} disabled={disabled}
            aria-label={t(`移除 ${attachment.file.name}`, `Remove ${attachment.file.name}`)}>×</button>
        </li>
      ))}
    </ul>}
    {progress && <ImageUploadProgress state={progress} kind={attachments[0]?.kind} />}
  </div>;
}
