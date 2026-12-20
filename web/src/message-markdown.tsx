import { isValidElement, memo, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly';
import { remarkLineBreaks } from './markdown-line-breaks';
import { remarkMarkdownFile } from './markdown-file';
import { t } from './i18n';
import {
  htmlFragment, isHtmlFilePath, isRasterImageFilePath, localFileName, localFilePathFromHref,
  messageFilePath, type OpenLocalFile,
} from './file-utils';
import { isSvgCodeClass, isSvgFilePath, LocalSvgImage, SvgPreview } from './svg-preview';
import { isMermaidCodeClass, MermaidDiagram } from './mermaid-diagram';
import type { TextPreviewDocument } from './app-types';

const markdownPlugins = [remarkGfm, remarkCjkFriendly, remarkLineBreaks];
const markdownFilePlugins = [...markdownPlugins, remarkMarkdownFile];

function messageUrlTransform(url: string) {
  return localFilePathFromHref(url) ? url : defaultUrlTransform(url);
}

export const MessageMarkdown = memo(function MessageMarkdown({
  text,
  attachmentPath,
  basePath,
  sessionCwd,
  compactLinks = false,
  filePreview = false,
  onDownloadFile: onOpenFile,
  onReadTextFile,
  onPreviewImage,
}: {
  text: string;
  attachmentPath?: string;
  basePath?: string;
  sessionCwd?: string;
  compactLinks?: boolean;
  filePreview?: boolean;
  onDownloadFile: OpenLocalFile;
  onReadTextFile?: (path: string) => Promise<TextPreviewDocument>;
  onPreviewImage?: (path: string) => void;
}) {
  const components = useMemo<Components>(() => ({
    table: ({ node: _node, children, ...props }) => (
      <div className="markdown-table-scroll" tabIndex={0} role="region" aria-label={t('表格', 'Table')}>
        <table {...props}>{children}</table>
      </div>
    ),
    pre: ({ node: _node, children, ...props }) => {
      const code = isValidElement<{ className?: string; children?: ReactNode }>(children)
        && children.type === 'code' ? children : null;
      if (code && isMermaidCodeClass(code.props.className)) {
        const source = String(code.props.children ?? '').replace(/\n$/, '');
        return <MermaidDiagram source={source} />;
      }
      if (code && isSvgCodeClass(code.props.className)) {
        return <SvgPreview source={String(code.props.children ?? '').replace(/\n$/, '')} />;
      }
      return <pre {...props}>{children}</pre>;
    },
    a: ({ node: _node, href, children, ...props }) => {
      const localPath = messageFilePath(href, basePath, sessionCwd);
      if (!localPath) return <a {...props} href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
      const previewImage = isRasterImageFilePath(localPath) ? onPreviewImage : undefined;
      const page = isHtmlFilePath(localPath) && Boolean(onReadTextFile);
      const open = () => previewImage ? previewImage(localPath) : onOpenFile(localPath, page ? htmlFragment(href) : undefined);
      const link = <a {...props} href={href} onClick={(event) => {
        event.preventDefault();
        open();
      }}>
        {(page || (previewImage && compactLinks)) && <svg className="file-link-icon" aria-hidden="true" viewBox="0 0 16 16">
          <rect x="1.5" y="2" width="13" height="12" rx="2.5" />
          {page ? <path d="M2 6h12M4 4h.5M6.5 4H7" /> : <><circle cx="10.5" cy="6" r="1.4" /><path d="m2 11 3.5-3 6 6" /></>}
        </svg>}
        {children}
      </a>;
      if (previewImage && !compactLinks) {
        return <span className="local-image-link">
          {link}
          <button type="button" className="local-image-preview-button" onClick={open}
            aria-label={t(`预览图片：${localFileName(localPath)}`, `Preview image: ${localFileName(localPath)}`)}>{t('预览', 'Preview')}</button>
        </span>;
      }
      return link;
    },
    img: ({ node: _node, src, alt, ...props }) => {
      if (!src) return null;
      const localPath = messageFilePath(src, basePath, sessionCwd);
      if (!localPath) return <img {...props} src={src} alt={alt || ''} loading="lazy" />;
      if (attachmentPath === localPath) return null;
      if (isRasterImageFilePath(localPath) && onPreviewImage) {
        return <button type="button" className="local-image-preview-button" onClick={() => onPreviewImage(localPath)}>
          {alt || localFileName(localPath)} · {t('预览', 'Preview')}
        </button>;
      }
      if (isSvgFilePath(localPath) && onReadTextFile) {
        return <LocalSvgImage path={localPath} name={alt || localFileName(localPath)}
          onRead={onReadTextFile} onOpen={onOpenFile} />;
      }
      return (
        <a href={src} onClick={(event) => {
          event.preventDefault();
          onOpenFile(localPath, isHtmlFilePath(localPath) ? htmlFragment(src) : undefined);
        }}>{alt || localFileName(localPath)}</a>
      );
    },
  }), [attachmentPath, basePath, sessionCwd, compactLinks, onOpenFile, onReadTextFile, onPreviewImage]);
  return (
    <ReactMarkdown
      remarkPlugins={filePreview ? markdownFilePlugins : markdownPlugins}
      components={components}
      urlTransform={messageUrlTransform}
    >
      {text}
    </ReactMarkdown>
  );
});
