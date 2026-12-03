import { t } from './i18n';

export type ImageUploadState = {
  phase: 'preparing' | 'sending' | 'confirming'; percent: number; imageNumber?: number; total?: number;
};

export function ImageUploadProgress({ state, kind = 'image' }: { state: ImageUploadState; kind?: 'image' | 'file' }) {
  const status = kind === 'file' ? (state.phase === 'preparing'
    ? t('正在准备文件…', 'Preparing file…')
    : state.phase === 'confirming'
      ? t('文件已发送，等待确认…', 'File sent, awaiting confirmation…')
      : t(`正在发送文件 · ${state.percent}%`, `Sending file · ${state.percent}%`)) : state.phase === 'preparing'
    ? t('正在准备图片…', 'Preparing image…')
    : state.phase === 'confirming'
      ? t('图片已发送，等待确认…', 'Image sent, awaiting confirmation…')
      : t(`正在发送图片 · ${state.percent}%`, `Sending image · ${state.percent}%`);
  const label = state.total && state.total > 1 ? `${status} (${state.imageNumber}/${state.total})` : status;
  return <div className="image-upload-progress">
    <small role="status">{label}</small>
    <progress max={100} value={state.phase === 'preparing' ? undefined : state.percent} aria-label={label} />
  </div>;
}
