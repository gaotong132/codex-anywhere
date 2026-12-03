export const MAX_MESSAGE_IMAGES = 8;
export type UserImageAttachment = { path: string; name: string };

const imageTag = /<image\b[^>\r\n]*>|&lt;image\b[^\r\n]*?&gt;/gi;
const pathAttribute = /\spath\s*=\s*(?:"([^"]+)"|'([^']+)'|&quot;(.+?)&quot;)/i;
const fileLabel = /^##[ \t]+([^:\r\n]+):[ \t]+(.+)$/gm;
const decodePath = (value: string) => value
  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'").replace(/&amp;/gi, '&');
const pathKey = (path: string) => path.replace(/\\/g, '/');

/** Recover only image references from persisted text and native input, never image data. */
export function userImageAttachments(content: unknown, nativePaths: unknown = []): UserImageAttachment[] {
  const parts = Array.isArray(content) ? content : [{ text: content }];
  const labels = new Map<string, string>();
  const images = new Map<string, UserImageAttachment>();
  const add = (value: unknown) => {
    if (typeof value !== 'string' || !value || value.length > 4096 || /[\u0000-\u001f]/.test(value)) return;
    const key = pathKey(value);
    if (images.size < MAX_MESSAGE_IMAGES && !images.has(key)) {
      images.set(key, { path: value, name: value.split(/[\\/]/).at(-1) || 'image' });
    }
  };
  for (const part of parts) {
    if (part?.type === 'localImage') add(part.path);
    if (typeof part?.text !== 'string') continue;
    for (const [, name, path] of part.text.matchAll(fileLabel)) labels.set(pathKey(path.trim()), name.trim());
    for (const [tag] of part.text.matchAll(imageTag)) {
      if (images.size >= MAX_MESSAGE_IMAGES) break;
      const path = pathAttribute.exec(tag);
      if (path) add(decodePath(path[1] || path[2] || path[3]).trim());
    }
  }
  if (Array.isArray(nativePaths)) for (const path of nativePaths.slice(0, MAX_MESSAGE_IMAGES)) add(path);
  return [...images.entries()].map(([key, image]) => ({ ...image, name: labels.get(key) || image.name }));
}

export function imageAttachmentFields<T extends UserImageAttachment>(images: T[]) {
  return images.length > 1 ? { attachments: images }
    : images.length ? { attachment: images[0] } : {};
}
